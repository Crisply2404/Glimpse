import type { ChatMessage, LLM, ToolCall, ToolSpec } from "./llm";
import { plan as runPlanner } from "./planner";
import { ORCHESTRATOR_SYSTEM } from "./prompts";
import { assess, rankCandidates } from "./scoring";
import { addCandidate, addNote, addSource, digest, findSourceByUrl, forDisplay, rejectCandidate, touch } from "./session";
import { costUsd, Tracer, type Pricing } from "./trace";
import { clampText, randomId } from "./text";
import { CATALOGS, type CatalogClient, type CatalogId } from "./tools/catalog";
import type { PageReader } from "./tools/page";
import type { SearchProvider } from "./tools/search";
import type { AgentEvent, RunRecord, Session, Span, TargetKind, ToolActivity, Usage } from "./types";
import { verifyCandidate } from "./verifier";

export type Budget = {
  maxSteps: number;
  maxSearches: number;
  maxPageReads: number;
  maxCatalogLookups: number;
  maxVerifications: number;
  maxTokens: number;
  deadlineMs: number;
};

export const DEFAULT_BUDGET: Budget = {
  maxSteps: 12,
  maxSearches: 10,
  maxPageReads: 10,
  maxCatalogLookups: 12,
  maxVerifications: 16,
  maxTokens: 600_000,
  deadlineMs: 270_000,
};

export type AgentDeps = {
  /** Orchestrator model. */
  llm: LLM;
  /** Verifier model; may be a cheaper model (model cascade). Defaults to `llm`. */
  verifierLlm?: LLM;
  search?: SearchProvider;
  catalogs: CatalogClient;
  pages: PageReader;
  pricing?: Pricing;
};

export type RunOptions = {
  budget?: Partial<Budget>;
  allowAskUser?: boolean;
  /** What changed since the previous run, e.g. "用户补充了线索：……". */
  instruction?: string;
  signal?: AbortSignal;
  onEvent?: (event: AgentEvent) => void;
};

export type RunResult = { session: Session; run: RunRecord; spans: Span[] };

const READ_ONLY_TOOLS = new Set(["search_web", "search_catalog", "read_page"]);
const KEEP_FULL_STEPS = 2;
const MAX_TOOL_OUTPUT = 4000;
const VERIFY_CONCURRENCY = 3;

const str = { type: "string" } as const;

export function toolSpecs(opts: { hasSearch: boolean; allowAskUser: boolean }): ToolSpec[] {
  const specs: ToolSpec[] = [];
  const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[]) =>
    specs.push({ type: "function", function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } } });

  if (opts.hasSearch) {
    fn(
      "search_web",
      "全网搜索。返回结果标题、链接和摘要，每条带 sourceId。可选 site 限定站点（如 reddit.com）。",
      { query: { ...str, description: "搜索词，英文关键词通常更好" }, site: { ...str, description: "可选，只搜这个域名" } },
      ["query"],
    );
  }
  fn(
    "search_catalog",
    `在结构化目录里按名字或关键词查实体，命中的都是本体页。目录：wikipedia（百科，支持 lang）、steam（PC 游戏）、app_store（iOS 应用和游戏）、open_library（书）、github（开源项目）、itunes_movie（电影）。`,
    { catalog: { type: "string", enum: [...CATALOGS] }, query: str, lang: { ...str, description: "wikipedia 语言代码：en / zh / ja 等" } },
    ["catalog", "query"],
  );
  fn("read_page", "读取一个网页的正文（商店页、百科、帖子等），作为可引用的来源。", { url: str }, ["url"]);
  fn(
    "add_candidates",
    "把候选加入候选池。每个候选必须引用至少一个已经看到的 sourceId；最好给出本体页 url。",
    {
      candidates: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: str,
            aliases: { type: "array", items: str },
            kind: { type: "string", enum: ["game", "movie", "tv", "book", "software", "website", "music", "product", "other"] },
            year: str,
            url: { ...str, description: "本体页（商店页/百科/官网/仓库）" },
            sourceIds: { type: "array", items: str },
            summary: str,
          },
          required: ["name", "sourceIds"],
        },
      },
    },
    ["candidates"],
  );
  fn(
    "verify_candidates",
    "让核查员逐条对照用户线索核实候选（每次最多 4 个）。来源太少时会自动读取候选的本体页。返回每条线索的判断。",
    { candidateIds: { type: "array", items: str } },
    ["candidateIds"],
  );
  fn("reject_candidate", "排除一个候选（例如来源讲的不是它，或与确定的线索明显矛盾）。", { candidateId: str, reason: str }, ["candidateId", "reason"]);
  fn("note", "写一条简短的工作笔记，会保存在会话里，下次继续时还能看到。", { text: str }, ["text"]);
  if (opts.allowAskUser) {
    fn(
      "ask_user",
      "向用户提一个容易回答、能区分头部候选的问题，然后暂停等待回答。每次运行最多一次。",
      { question: str, options: { type: "array", items: str, description: "2~4 个选项" } },
      ["question", "options"],
    );
  }
  fn("finish", "结束本次检索。", { summary: { ...str, description: "一句话总结结果" } }, ["summary"]);
  return specs;
}

function emptyUsage(): Usage {
  return { llmCalls: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, searches: 0, pageReads: 0, catalogLookups: 0 };
}

function cap(value: unknown) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length <= MAX_TOOL_OUTPUT ? text : `${text.slice(0, MAX_TOOL_OUTPUT)}…[截断]`;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>) {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

type ToolOutcome = { content: string; summary: string; ok: boolean; terminal?: "finish" | "ask" };

type HistoryEntry = { step: number; assistant: ChatMessage; results: Array<{ callId: string; content: string; summary: string }>; extra?: ChatMessage[] };

/**
 * One run of the search agent over a session. The session is mutated in place
 * (pass a copy if you need the original) and returned.
 */
export async function runAgent(session: Session, deps: AgentDeps, opts: RunOptions = {}): Promise<RunResult> {
  const budget = { ...DEFAULT_BUDGET, ...opts.budget };
  const allowAskUser = opts.allowAskUser ?? true;
  const emit = (e: AgentEvent) => opts.onEvent?.(e);
  const tracer = new Tracer((span) => emit({ type: "span", span }));
  const usage = emptyUsage();
  const run: RunRecord = { id: randomId("run"), startedAt: new Date().toISOString(), steps: 0, status: "running", stopReason: "", usage };
  const runSpan = tracer.start("run", "agent.run");
  const counters = { verifications: 0 };
  let askedThisRun = false;

  const metered = (llm: LLM, kind: Span["kind"], name: string, parent?: string): LLM => ({
    model: llm.model,
    async chat(req) {
      const span = tracer.start(kind, name, parent, { model: llm.model });
      try {
        const res = await llm.chat({ ...req, signal: req.signal ?? opts.signal });
        usage.llmCalls += 1;
        usage.inputTokens += res.usage.inputTokens;
        usage.cachedInputTokens += res.usage.cachedInputTokens;
        usage.outputTokens += res.usage.outputTokens;
        tracer.end(span, { inputTokens: res.usage.inputTokens, outputTokens: res.usage.outputTokens });
        return res;
      } catch (e) {
        tracer.end(span, { error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    },
  });

  emit({ type: "run_started", runId: run.id, at: run.startedAt });
  session.status = "running";
  session.pendingQuestion = undefined;
  touch(session);

  let planHint = "";
  try {
    // ---- Plan: split the memory into checkable clues, once per session. ----
    if (!session.clues.some((c) => c.origin === "derived") && session.runs.length === 0) {
      const { plan } = await runPlanner(session, metered(deps.llm, "llm", "planner", runSpan.id), opts.signal);
      emit({ type: "plan", targetKind: plan.targetKind, clues: plan.clues, queries: plan.queries });
      planHint = [
        plan.queries.length ? `建议的首轮搜索词：${plan.queries.join(" ｜ ")}` : "",
        plan.catalogs.length ? `建议先查的目录：${plan.catalogs.join("、")}` : "",
        plan.suspects.length ? `凭模型知识怀疑的对象（只是假设，需要找到来源并核实）：\n${plan.suspects.map((s) => `- ${s.name}：${s.why}`).join("\n")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      emit({ type: "session", session: forDisplay(session) });
    }

    const orchestrator = metered(deps.llm, "llm", "orchestrator", runSpan.id);
    const verifierBase = deps.verifierLlm ?? deps.llm;
    const tools = toolSpecs({ hasSearch: Boolean(deps.search), allowAskUser });

    const intro = [
      "任务：帮用户找回他想不起名字的东西。",
      planHint,
      opts.instruction ? `自上次运行以来的变化：${opts.instruction}` : "",
      session.runs.length ? "这是同一会话的后续运行：先处理变化（新线索要核实现有头部候选），再决定是否继续搜索。" : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const history: HistoryEntry[] = [];
    let nudges = 0;
    let solvedStreak = 0;
    let terminal: ToolOutcome["terminal"];
    const t0 = Date.now();

    const left = () =>
      `搜索 ${deps.search ? budget.maxSearches - usage.searches : 0} 次，读页 ${budget.maxPageReads - usage.pageReads} 次，目录 ${budget.maxCatalogLookups - usage.catalogLookups} 次，核查 ${budget.maxVerifications - counters.verifications} 个候选`;

    // ---- Tool executors ----
    const exec = async (call: ToolCall, step: number, parent: string): Promise<ToolOutcome> => {
      let args: Record<string, unknown>;
      try {
        args = JSON.parse(call.function.arguments || "{}");
      } catch {
        return { ok: false, content: cap({ error: "参数不是合法 JSON" }), summary: "参数错误" };
      }
      const activity: ToolActivity = { callId: call.id, step, name: call.function.name, args, status: "running" };
      emit({ type: "tool", activity: { ...activity } });
      const span = tracer.start("tool", call.function.name, parent);
      const started = Date.now();
      let outcome: ToolOutcome;
      try {
        outcome = await dispatch(call.function.name, args, step, span.id);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        outcome = { ok: false, content: cap({ error: msg }), summary: clampText(msg, 120) };
      }
      tracer.end(span, outcome.ok ? undefined : { error: outcome.summary });
      emit({ type: "tool", activity: { ...activity, status: outcome.ok ? "ok" : "error", summary: outcome.summary, ms: Date.now() - started } });
      return outcome;
    };

    const fail = (msg: string): ToolOutcome => ({ ok: false, content: cap({ error: msg }), summary: msg });

    const dispatch = async (name: string, a: Record<string, unknown>, step: number, spanId: string): Promise<ToolOutcome> => {
      switch (name) {
        case "search_web": {
          if (!deps.search) return fail("没有配置网页搜索，请改用 search_catalog");
          if (usage.searches >= budget.maxSearches) return fail("网页搜索预算已用完");
          const query = clampText(String(a.query ?? ""), 200);
          if (!query) return fail("query 为空");
          const site = a.site ? String(a.site).replace(/^https?:\/\//, "").split("/")[0] : undefined;
          usage.searches += 1;
          const hits = await deps.search.search(query, { site, maxResults: 8, signal: opts.signal });
          session.queriesTried.push(site ? `${query} site:${site}` : query);
          const rows = hits.map((h) => {
            const src = addSource(session, { kind: "search", origin: deps.search!.id, url: h.url, title: h.title, text: `${h.title}\n${h.snippet}` });
            return { sourceId: src.id, title: clampText(h.title, 120), url: src.url, snippet: clampText(h.snippet, 320) };
          });
          return { ok: true, content: cap(rows), summary: rows.length ? `${rows.length} 条：${rows.slice(0, 3).map((r) => clampText(r.title, 40)).join("；")}` : "没有结果" };
        }
        case "search_catalog": {
          if (usage.catalogLookups >= budget.maxCatalogLookups) return fail("目录查询预算已用完");
          const catalog = String(a.catalog ?? "") as CatalogId;
          if (!(CATALOGS as readonly string[]).includes(catalog)) return fail(`未知目录：${catalog}`);
          const query = clampText(String(a.query ?? ""), 160);
          if (!query) return fail("query 为空");
          usage.catalogLookups += 1;
          const entries = await deps.catalogs.search(catalog, query, { lang: a.lang ? String(a.lang) : undefined, signal: opts.signal });
          session.queriesTried.push(`${catalog}:${query}`);
          const rows = entries.map((e) => {
            const src = addSource(session, { kind: "catalog", origin: catalog, url: e.url, title: e.name, text: e.text, imageUrl: e.imageUrl });
            return { sourceId: src.id, name: e.name, url: src.url, kind: e.kind, year: e.year, text: clampText(e.text, 260) };
          });
          return { ok: true, content: cap(rows), summary: rows.length ? `${rows.length} 个：${rows.slice(0, 4).map((r) => r.name).join("、")}` : "没有命中" };
        }
        case "read_page": {
          const url = String(a.url ?? "");
          const cached = findSourceByUrl(session, url);
          // A stopped run leaves only trimmed (≤400 char) snapshots in the browser; re-read those.
          if (cached && cached.kind === "page" && cached.text.length > 400) {
            return { ok: true, content: cap({ sourceId: cached.id, title: cached.title, url: cached.url, text: clampText(cached.text, 2500) }), summary: `（已读过）${clampText(cached.title, 60)}` };
          }
          if (usage.pageReads >= budget.maxPageReads) return fail("读页预算已用完");
          usage.pageReads += 1;
          const page = await deps.pages.read(url, opts.signal);
          const src = addSource(session, { kind: "page", origin: page.reader, url: page.url, title: page.title, text: page.text, imageUrl: page.imageUrl });
          return { ok: true, content: cap({ sourceId: src.id, title: page.title, url: src.url, text: clampText(page.text, 2500) }), summary: clampText(page.title, 80) };
        }
        case "add_candidates": {
          const list = Array.isArray(a.candidates) ? (a.candidates as Array<Record<string, unknown>>) : [];
          if (!list.length) return fail("candidates 为空");
          const rows = list.slice(0, 10).map((c) => {
            const sourceIds = Array.isArray(c.sourceIds) ? c.sourceIds.map(String) : [];
            const imageUrl = sourceIds.map((id) => session.sources[id]?.imageUrl).find(Boolean);
            const res = addCandidate(
              session,
              {
                name: String(c.name ?? ""),
                aliases: Array.isArray(c.aliases) ? c.aliases.map(String) : [],
                kind: c.kind ? (String(c.kind) as TargetKind) : undefined,
                year: c.year ? String(c.year) : undefined,
                url: c.url ? String(c.url) : undefined,
                imageUrl,
                summary: c.summary ? String(c.summary) : undefined,
                sourceIds,
              },
              step,
            );
            return res.ok ? { id: res.candidate.id, name: res.candidate.name, merged: res.merged } : { name: String(c.name ?? ""), error: res.error };
          });
          const added = rows.filter((r) => !("error" in r));
          return { ok: added.length > 0, content: cap(rows), summary: added.length ? `加入 ${added.map((r) => r.name).join("、")}` : String((rows[0] as { error?: string }).error ?? "没有加入") };
        }
        case "verify_candidates": {
          const ids = (Array.isArray(a.candidateIds) ? a.candidateIds.map(String) : []).slice(0, 4);
          const targets = ids.map((id) => session.candidates.find((c) => c.id === id && c.status === "active")).filter(Boolean) as Session["candidates"];
          if (!targets.length) return fail("candidateIds 里没有有效的活跃候选");
          const room = budget.maxVerifications - counters.verifications;
          if (room <= 0) return fail("核查预算已用完");
          const batch = targets.slice(0, room);
          counters.verifications += batch.length;

          const results = await mapLimit(batch, VERIFY_CONCURRENCY, async (cand) => {
            // Auto-enrich: search snippets alone rarely contain enough to quote.
            const richText = cand.sourceIds.map((id) => session.sources[id]).filter((s) => s && s.kind !== "search").reduce((n, s) => n + s!.text.length, 0);
            const readBefore = cand.url ? findSourceByUrl(session, cand.url) : undefined;
            const hasFullPage = readBefore?.kind === "page" && readBefore.text.length > 400;
            if (hasFullPage && !cand.sourceIds.includes(readBefore!.id)) cand.sourceIds.push(readBefore!.id);
            if (richText < 800 && cand.url && !hasFullPage && usage.pageReads < budget.maxPageReads) {
              try {
                usage.pageReads += 1;
                const page = await tracer.wrap("tool", "read_page(auto)", spanId, () => deps.pages.read(cand.url!, opts.signal));
                const src = addSource(session, { kind: "page", origin: page.reader, url: page.url, title: page.title, text: page.text, imageUrl: page.imageUrl });
                if (!cand.sourceIds.includes(src.id)) cand.sourceIds.push(src.id);
                cand.imageUrl ??= page.imageUrl;
              } catch {
                /* verify with what we have */
              }
            }
            try {
              return await verifyCandidate(session, cand, metered(verifierBase, "verifier", `verify:${clampText(cand.name, 40)}`, spanId), opts.signal);
            } catch (e) {
              return { candidateId: cand.id, error: e instanceof Error ? e.message : String(e) } as const;
            }
          });

          const ranked = rankCandidates(session);
          const rows = results.map((r) => {
            const cand = session.candidates.find((c) => c.id === r.candidateId)!;
            if ("error" in r) return { id: cand.id, name: cand.name, error: r.error };
            const r2 = ranked.find((x) => x.id === cand.id);
            return {
              id: cand.id,
              name: cand.name,
              sameEntity: r.sameEntity,
              confidence: r2 ? `${(r2.confidence * 100).toFixed(0)}%` : "-",
              checks: Object.fromEntries(session.clues.map((cl) => [cl.id, cand.checks[cl.id]?.verdict ?? "unknown"])),
              downgraded: r.downgraded,
              hint: r.sameEntity ? undefined : "来源讲的不是这个候选：换个来源再核查，或者排除它",
            };
          });
          return {
            ok: rows.some((r) => !("error" in r)),
            content: cap(rows),
            summary: rows.map((r) => ("error" in r ? `${r.name} 失败` : `${r.name} ${r.confidence}`)).join("；"),
          };
        }
        case "reject_candidate": {
          const ok = rejectCandidate(session, String(a.candidateId ?? ""), "agent", String(a.reason ?? ""));
          return ok ? { ok, content: cap({ ok }), summary: clampText(String(a.reason ?? ""), 80) } : fail("没有这个候选");
        }
        case "note": {
          addNote(session, String(a.text ?? ""));
          return { ok: true, content: cap({ ok: true }), summary: clampText(String(a.text ?? ""), 80) };
        }
        case "ask_user": {
          if (!allowAskUser) return fail("当前环境不能向用户提问");
          if (askedThisRun) return fail("本次运行已经问过一次了");
          const question = clampText(String(a.question ?? ""), 200);
          if (!question) return fail("question 为空");
          const options = (Array.isArray(a.options) ? a.options.map((o) => clampText(String(o), 60)) : []).filter(Boolean).slice(0, 4);
          askedThisRun = true;
          session.pendingQuestion = { question, options, askedAt: new Date().toISOString() };
          return { ok: true, content: cap({ ok: true }), summary: question, terminal: "ask" };
        }
        case "finish": {
          run.stopReason = clampText(String(a.summary ?? "完成"), 200);
          return { ok: true, content: cap({ ok: true }), summary: run.stopReason, terminal: "finish" };
        }
        default:
          return fail(`未知工具：${name}`);
      }
    };

    // ---- The loop ----
    for (let step = 1; step <= budget.maxSteps; step++) {
      if (opts.signal?.aborted) {
        run.stopReason = "已取消";
        break;
      }
      if (Date.now() - t0 > budget.deadlineMs) {
        run.stopReason = "时间预算用完";
        break;
      }
      if (usage.inputTokens + usage.outputTokens > budget.maxTokens) {
        run.stopReason = "token 预算用完";
        break;
      }
      run.steps = step;
      const stepSpan = tracer.start("step", `step ${step}`, runSpan.id);

      const assessment = assess(session);
      const stateBlock = [
        `当前状态（第 ${step}/${budget.maxSteps} 步）：`,
        digest(session),
        `预算剩余：${left()}。`,
        `系统评估：${assessment.reason}${assessment.solved ? "。已经可以 finish，除非还有明显疑点。" : ""}`,
        step === budget.maxSteps ? "这是最后一步：请调用 finish。" : "",
      ]
        .filter(Boolean)
        .join("\n");

      const messages: ChatMessage[] = [
        { role: "system", content: ORCHESTRATOR_SYSTEM },
        { role: "user", content: intro },
      ];
      history.forEach((h, i) => {
        const old = i < history.length - KEEP_FULL_STEPS;
        messages.push(h.assistant);
        for (const r of h.results) messages.push({ role: "tool", tool_call_id: r.callId, content: old ? `[已压缩] ${r.summary}` : r.content });
        if (h.extra) messages.push(...h.extra);
      });
      messages.push({ role: "user", content: stateBlock });

      const res = await orchestrator.chat({ messages, tools });
      const thought = res.content?.trim() ? clampText(res.content, 400) : undefined;
      emit({ type: "step", step, thought });

      if (!res.toolCalls.length) {
        nudges += 1;
        tracer.end(stepSpan);
        if (nudges >= 2) {
          run.stopReason = thought ?? "模型停止调用工具";
          break;
        }
        history.push({
          step,
          assistant: { role: "assistant", content: res.content ?? "", ...(res.reasoningContent !== undefined ? { reasoning_content: res.reasoningContent } : {}) },
          results: [],
          extra: [{ role: "user", content: "请通过工具继续；如果已经完成，请调用 finish。" }],
        });
        continue;
      }

      const calls = res.toolCalls.slice(0, 8);
      const outcomes = new Map<string, ToolOutcome>();
      const readOnly = calls.filter((c) => READ_ONLY_TOOLS.has(c.function.name));
      await Promise.all(readOnly.map(async (c) => outcomes.set(c.id, await exec(c, step, stepSpan.id))));
      for (const c of calls) {
        if (outcomes.has(c.id)) continue;
        outcomes.set(c.id, await exec(c, step, stepSpan.id));
        if (outcomes.get(c.id)!.terminal) break;
      }

      history.push({
        step,
        assistant: {
          role: "assistant",
          content: res.content ?? null,
          tool_calls: calls,
          ...(res.reasoningContent !== undefined ? { reasoning_content: res.reasoningContent } : {}),
        },
        results: calls.map((c) => {
          const o = outcomes.get(c.id) ?? { content: cap({ error: "未执行：本步已结束" }), summary: "未执行" };
          return { callId: c.id, content: o.content, summary: o.summary };
        }),
      });
      tracer.end(stepSpan);
      touch(session);
      emit({ type: "session", session: forDisplay(session) });

      terminal = [...outcomes.values()].find((o) => o.terminal)?.terminal;
      if (terminal) break;

      // Converged for two consecutive steps: stop paying for more steps.
      solvedStreak = assess(session).solved ? solvedStreak + 1 : 0;
      if (solvedStreak >= 2) {
        run.stopReason = "已收敛";
        break;
      }
    }

    if (terminal === "ask") {
      session.status = "needs_input";
      run.stopReason = "等待用户回答";
      emit({ type: "question", question: session.pendingQuestion! });
    } else {
      const final = assess(session);
      session.status = final.solved ? "solved" : "exhausted";
      run.stopReason ||= final.solved ? final.reason : "预算用完";
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    session.status = "error";
    run.stopReason = msg;
    emit({ type: "error", message: msg });
  }

  tracer.end(runSpan, { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens });
  run.status = session.status;
  run.endedAt = new Date().toISOString();
  run.costUsd = costUsd(usage, deps.pricing);
  session.runs = [...session.runs, run].slice(-20);
  touch(session);
  // The full session (with source texts) goes back to the caller: the server
  // keeps no state, and the next run needs the texts to verify new clues.
  emit({ type: "done", session, run, spans: tracer.spans });
  return { session, run, spans: tracer.spans };
}
