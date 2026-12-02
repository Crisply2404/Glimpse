/* eslint-disable no-console */
// Benchmark Glimpse on eval/cases.jsonl.
//
//   npm run eval -- --mode agent            full agent (default)
//   npm run eval -- --mode closed-book      one model call, no tools: "name 5 guesses"
//   npm run eval -- --mode search-only      no model: does the raw description's top-10 web results mention the answer?
//
// Options: --cases FILE  --ids a,b  --limit N  --concurrency N  --max-steps N  --label NAME  --no-web
// Results are written to eval/results/<date>-<mode>[-label].json.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { runAgent } from "../src/core/agent";
import { buildDeps, settingsFromEnv } from "../src/core/config";
import { parseCases, rankInText, rankOfAnswer, summarize, summaryTable, type CaseResult, type EvalCase } from "../src/core/eval";
import { createOpenAICompatible, parseJsonObject } from "../src/core/llm";
import { rankCandidates } from "../src/core/scoring";
import { addClue, createSession } from "../src/core/session";
import { createSearchProvider } from "../src/core/tools/search";
import { costUsd } from "../src/core/trace";

type Mode = "agent" | "closed-book" | "search-only";

function arg(name: string, fallback = "") {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? "") : fallback;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>) {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

async function runCase(mode: Mode, c: EvalCase, maxSteps: number, webSearch: boolean): Promise<CaseResult> {
  const t0 = Date.now();
  const base = { id: c.id, kind: c.kind, top: [] as string[], rank: 0 };

  if (mode === "search-only") {
    const key = process.env.TAVILY_API_KEY ? "tavily" : process.env.BRAVE_API_KEY ? "brave" : "";
    if (!key) throw new Error("search-only 需要 TAVILY_API_KEY 或 BRAVE_API_KEY");
    const search = createSearchProvider(key, key === "tavily" ? process.env.TAVILY_API_KEY! : process.env.BRAVE_API_KEY!);
    const hits = await search.search(c.description, { maxResults: 10 });
    return { ...base, top: hits.slice(0, 5).map((h) => h.title), rank: rankInText(hits.map((h) => `${h.title}\n${h.snippet}`), c.answers), ms: Date.now() - t0 };
  }

  const settings = settingsFromEnv();
  if (!settings) throw new Error("需要 LLM_API_KEY（或 OPENAI_API_KEY）");

  if (mode === "closed-book") {
    const llm = createOpenAICompatible({ apiKey: settings.llm.apiKey, baseUrl: settings.llm.baseUrl, model: settings.llm.model });
    const res = await llm.chat({
      json: true,
      messages: [
        { role: "system", content: '用户在找一个想不起名字的作品或产品。只根据你自己的知识，给出最可能的 5 个名字，按可能性排序。只输出 JSON：{"guesses":["..."]}' },
        { role: "user", content: c.description },
      ],
    });
    const guesses = (parseJsonObject<{ guesses?: string[] }>(res.content).guesses ?? []).map(String).slice(0, 5);
    return {
      ...base,
      top: guesses,
      rank: rankOfAnswer(guesses.map((name) => ({ name })), c.answers),
      llmCalls: 1,
      tokens: res.usage.inputTokens + res.usage.outputTokens,
      inputTokens: res.usage.inputTokens,
      cachedTokens: res.usage.cachedInputTokens,
      costUsd: costUsd(res.usage, settings.pricing),
      ms: Date.now() - t0,
    };
  }

  const session = createSession(c.description);
  for (const clue of c.clues ?? []) addClue(session, { text: clue.text, polarity: clue.polarity, origin: "user", weight: 2 });
  const { run } = await runAgent(session, buildDeps(webSearch ? settings : { ...settings, search: undefined }), { allowAskUser: false, budget: { maxSteps } });
  const ranked = rankCandidates(session);
  return {
    ...base,
    top: ranked.slice(0, 5).map((r) => `${r.name} ${(r.confidence * 100).toFixed(0)}%`),
    rank: rankOfAnswer(ranked, c.answers),
    status: session.status,
    steps: run.steps,
    llmCalls: run.usage.llmCalls,
    tokens: run.usage.inputTokens + run.usage.outputTokens,
    inputTokens: run.usage.inputTokens,
    cachedTokens: run.usage.cachedInputTokens,
    searches: run.usage.searches + run.usage.catalogLookups,
    costUsd: run.costUsd,
    ms: Date.now() - t0,
    error: session.status === "error" ? run.stopReason : undefined,
  };
}

async function main() {
  const mode = (arg("mode", "agent") as Mode) || "agent";
  if (!["agent", "closed-book", "search-only"].includes(mode)) throw new Error(`未知 mode：${mode}`);
  const casesFile = arg("cases", "eval/cases.jsonl");
  let cases = parseCases(await readFile(casesFile, "utf8"));
  const ids = arg("ids");
  if (ids) cases = cases.filter((c) => ids.split(",").includes(c.id));
  const limit = Number(arg("limit", "0"));
  if (limit > 0) cases = cases.slice(0, limit);
  const concurrency = Number(arg("concurrency", mode === "agent" ? "3" : "4"));
  const maxSteps = Number(arg("max-steps", "12"));
  // --no-web：agent 模式下不给全网搜索，只用免 Key 的目录
  const webSearch = !process.argv.includes("--no-web");

  const model = settingsFromEnv()?.llm.model;
  const webLabel = mode === "agent" ? ` web=${webSearch ? settingsFromEnv()?.search?.provider ?? "off" : "off"}` : "";
  console.log(`mode=${mode} cases=${cases.length} concurrency=${concurrency}${mode !== "search-only" ? ` model=${model}` : ""}${webLabel}`);

  const results = await mapLimit(cases, concurrency, async (c) => {
    let r: CaseResult;
    try {
      r = await runCase(mode, c, maxSteps, webSearch);
    } catch (e) {
      r = { id: c.id, kind: c.kind, top: [], rank: 0, ms: 0, error: e instanceof Error ? e.message : String(e) };
    }
    console.log(`${r.rank === 1 ? "✓" : r.rank > 0 ? `~${r.rank}` : "✗"} ${c.id.padEnd(20)} ${r.error ? `ERROR ${r.error.slice(0, 100)}` : r.top.slice(0, 3).join(" | ")}`);
    return r;
  });

  const summary = summarize(results);
  const label = arg("label");
  const name = `${new Date().toISOString().slice(0, 10)}-${mode}${label ? `-${label}` : ""}`;
  const out = path.join("eval", "results", `${name}.json`);
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(
    out,
    `${JSON.stringify({ mode, model: mode === "search-only" ? undefined : model, webSearch: mode === "agent" ? webSearch : undefined, cases: casesFile, at: new Date().toISOString(), summary, results }, null, 2)}\n`,
  );

  console.log(`\n${summaryTable([{ label: `${mode}${model && mode !== "search-only" ? ` (${model})` : ""}${webLabel}`, summary }])}`);
  if (summary.totalCostUsd !== undefined) console.log(`total cost $${summary.totalCostUsd.toFixed(4)}`);
  console.log(`\nby kind: ${Object.entries(summary.byKind).map(([k, v]) => `${k} ${v.hit1}/${v.n}`).join(", ")}`);
  console.log(`saved ${out}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
