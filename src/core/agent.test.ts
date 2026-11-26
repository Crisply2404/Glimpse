import { describe, expect, it } from "vitest";

import { runAgent, toolSpecs, type AgentDeps } from "./agent";
import { rankCandidates } from "./scoring";
import { createSession } from "./session";
import { call, canonicalUrl, fakeCatalogs, fakePages, fakeSearch, json, reply, scriptedLLM, stableId, type Script } from "./testing";
import type { AgentEvent } from "./types";

const PUDDLE_URL = "https://apps.apple.com/us/app/puddle/id123";
const WMW_URL = "https://example.com/wmw";
const clue = (text: string, polarity = "include") => stableId("clue", `${polarity}:${text}`);
const src = (kind: string, url: string) => stableId("src", `${kind}:${canonicalUrl(url)}`);
const cand = (name: string, url: string) => stableId("cand", `${name}:${canonicalUrl(url)}`);

const planner: Script["planner"] = () =>
  json({
    targetKind: "game",
    clues: [
      { text: "手机游戏", polarity: "include", weight: 3 },
      { text: "控制液体", polarity: "include", weight: 2 },
      { text: "靠倾斜控制", polarity: "include", weight: 2 },
    ],
    queries: ["tilt liquid puzzle game"],
    suspects: [{ name: "Puddle", why: "倾斜控制液体" }],
    catalogs: ["app_store"],
  });

function deps(script: Script, overrides: Partial<AgentDeps> = {}) {
  const llm = scriptedLLM(script);
  const search = fakeSearch({
    "tilt liquid puzzle game": [{ title: "Where's My Water?", url: WMW_URL, snippet: "Guide water to Swampy's bathtub by digging through dirt. A mobile puzzle game." }],
  });
  const catalogs = fakeCatalogs({
    "app_store:puddle": [{ name: "Puddle", url: PUDDLE_URL, kind: "game", text: "Puddle — App Store (Games). Physics puzzle." }],
  });
  const pages = fakePages({
    [PUDDLE_URL]: {
      url: PUDDLE_URL,
      title: "Puddle",
      reader: "app_store",
      text: "Puddle — App Store app. Tilt your device to guide the liquid through dangerous levels. Available on iPhone and iPad.",
    },
  });
  return { llm, search, pages, deps: { llm, search, catalogs, pages, ...overrides } satisfies AgentDeps };
}

const happyScript: Script = {
  planner,
  steps: [
    () => reply([call("search_catalog", { catalog: "app_store", query: "puddle" }), call("search_web", { query: "tilt liquid puzzle game" })], "先查怀疑对象，同时全网搜机制关键词"),
    () =>
      reply([
        call("add_candidates", {
          candidates: [
            { name: "Puddle", url: PUDDLE_URL, sourceIds: [src("catalog", PUDDLE_URL)] },
            { name: "Where's My Water?", url: WMW_URL, sourceIds: [src("search", WMW_URL)] },
          ],
        }),
      ]),
    () => reply([call("verify_candidates", { candidateIds: [cand("Puddle", PUDDLE_URL), cand("Where's My Water?", WMW_URL)] })]),
    () => reply([call("finish", { summary: "Puddle 符合全部线索" })]),
  ],
  verifier: (req) => {
    const user = String(req.messages[1].content);
    const page = src("page", PUDDLE_URL);
    if (user.includes("候选：Puddle")) {
      return json({
        sameEntity: true,
        about: { kind: "game", year: "2012", summary: "倾斜设备引导液体的物理解谜游戏" },
        checks: [
          { clueId: clue("手机游戏"), verdict: "consistent", quote: "Available on iPhone and iPad", sourceId: page, note: "" },
          { clueId: clue("控制液体"), verdict: "consistent", quote: "guide the liquid", sourceId: page, note: "" },
          { clueId: clue("靠倾斜控制"), verdict: "consistent", quote: "Tilt your device", sourceId: page, note: "" },
        ],
      });
    }
    const s = src("search", WMW_URL);
    return json({
      sameEntity: true,
      checks: [
        { clueId: clue("手机游戏"), verdict: "consistent", quote: "available on every phone ever made", sourceId: s, note: "编造的引用" },
        { clueId: clue("控制液体"), verdict: "consistent", quote: "Guide water to Swampy's bathtub", sourceId: s, note: "" },
        { clueId: clue("靠倾斜控制"), verdict: "inconsistent", quote: "by digging through dirt", sourceId: s, note: "靠挖土不是倾斜" },
      ],
    });
  },
};

describe("runAgent", () => {
  it("plans, searches in parallel, nominates, verifies and converges on the grounded answer", async () => {
    const { deps: d, llm, search, pages } = deps(happyScript);
    const events: AgentEvent[] = [];
    const session = createSession("小时候在手机上玩的，倾斜屏幕控制一滩水过关的解谜游戏");
    const { run } = await runAgent(session, d, { onEvent: (e) => events.push(e) });

    expect(session.status).toBe("solved");
    expect(session.clues.map((c) => c.text)).toEqual(["手机游戏", "控制液体", "靠倾斜控制"]);
    expect(session.targetKind).toBe("game");

    const ranked = rankCandidates(session);
    expect(ranked[0].name).toBe("Puddle");
    expect(ranked[0].confidence).toBeGreaterThan(0.7);
    expect(ranked[0].summary).toContain("液体");

    // The invented quote for Where's My Water? did not count.
    const wmw = session.candidates.find((c) => c.name === "Where's My Water?")!;
    expect(wmw.checks[clue("手机游戏")].verdict).toBe("unknown");
    expect(wmw.checks[clue("靠倾斜控制")].verdict).toBe("inconsistent");

    // Catalog text was too thin, so the runtime read the store page before verifying.
    expect(pages.reads).toContain(PUDDLE_URL);
    expect(search.queries).toEqual(["tilt liquid puzzle game"]);
    expect(run.usage).toMatchObject({ searches: 1, catalogLookups: 1 });
    expect(run.usage.llmCalls).toBe(1 + 4 + 2);
    expect(run.stopReason).toBe("Puddle 符合全部线索");

    // Planner suspicions reach the orchestrator as hypotheses, not answers.
    const firstStep = llm.requests.find((r) => r.role === "orchestrator")!.req;
    expect(String(firstStep.messages[1].content)).toContain("Puddle");

    // Older tool outputs are compacted; the state block carries what matters.
    const lastStep = llm.requests.filter((r) => r.role === "orchestrator").at(-1)!.req;
    expect(lastStep.messages.some((m) => m.role === "tool" && String(m.content).startsWith("[已压缩]"))).toBe(true);
    expect(String(lastStep.messages.at(-1)!.content)).toContain("当前状态");

    const kinds = events.map((e) => e.type);
    expect(kinds[0]).toBe("run_started");
    expect(kinds).toContain("plan");
    expect(kinds.at(-1)).toBe("done");
    const toolEvents = events.filter((e): e is Extract<AgentEvent, { type: "tool" }> => e.type === "tool");
    expect(toolEvents.filter((e) => e.activity.status === "running")).toHaveLength(5);
    expect(toolEvents.filter((e) => e.activity.status === "ok")).toHaveLength(5);
  });

  it("pauses with a question and resumes in a later run without re-planning", async () => {
    const script: Script = {
      planner,
      steps: [() => reply([call("ask_user", { question: "是在手机上还是电脑上玩的？", options: ["手机", "电脑"] })])],
    };
    const { deps: d, llm } = deps(script);
    const session = createSession("倾斜控制一滩水的游戏");
    await runAgent(session, d);
    expect(session.status).toBe("needs_input");
    expect(session.pendingQuestion?.options).toEqual(["手机", "电脑"]);

    await runAgent(session, d, { instruction: "用户回答：手机" });
    expect(llm.requests.filter((r) => r.role === "planner")).toHaveLength(1);
    expect(session.pendingQuestion).toBeUndefined();
    expect(session.runs).toHaveLength(2);
  });

  it("refuses tool calls past their budget and lets the model recover", async () => {
    const script: Script = {
      planner,
      steps: [() => reply([call("search_web", { query: "tilt liquid puzzle game" })]), () => reply([call("finish", { summary: "没预算了" })])],
    };
    const { deps: d, llm, search } = deps(script);
    const session = createSession("倾斜控制一滩水的游戏");
    await runAgent(session, d, { budget: { maxSearches: 0 } });
    expect(search.queries).toHaveLength(0);
    const second = llm.requests.filter((r) => r.role === "orchestrator")[1].req;
    expect(second.messages.find((m) => m.role === "tool")?.content).toContain("预算已用完");
    expect(session.status).toBe("exhausted");
  });

  it("rejects nominations that cite sources the agent never saw", async () => {
    const script: Script = {
      planner,
      steps: [() => reply([call("add_candidates", { candidates: [{ name: "Made Up", sourceIds: ["src_nope"] }] })]), () => reply([call("finish", { summary: "x" })])],
    };
    const { deps: d } = deps(script);
    const session = createSession("倾斜控制一滩水的游戏");
    await runAgent(session, d);
    expect(session.candidates).toHaveLength(0);
  });

  it("stops after two consecutive converged steps even if the model keeps going", async () => {
    const keepGoing = () => reply([call("note", { text: "再看看" })]);
    const script: Script = { ...happyScript, steps: [...happyScript.steps.slice(0, 3), keepGoing, keepGoing, keepGoing, keepGoing] };
    const { deps: d } = deps(script);
    const session = createSession("小时候在手机上玩的，倾斜屏幕控制一滩水过关的解谜游戏");
    const { run } = await runAgent(session, d);
    expect(run.stopReason).toBe("已收敛");
    expect(run.steps).toBe(4);
  });

  it("stops when the model stops calling tools", async () => {
    const talk = () => reply([], "我觉得是 Puddle");
    const { deps: d } = deps({ planner, steps: [talk, talk, talk] });
    const session = createSession("倾斜控制一滩水的游戏");
    const { run } = await runAgent(session, d);
    expect(run.steps).toBe(2);
  });

  it("reports provider failures as a run error instead of throwing", async () => {
    const { deps: d } = deps({ planner: () => { throw new Error("模型服务返回 HTTP 401"); }, steps: [] });
    const session = createSession("x");
    const events: AgentEvent[] = [];
    await runAgent(session, d, { onEvent: (e) => events.push(e) });
    expect(session.status).toBe("error");
    expect(events.some((e) => e.type === "error" && e.message.includes("401"))).toBe(true);
  });

  it("offers web search and ask_user only when available", () => {
    const names = (o: Parameters<typeof toolSpecs>[0]) => toolSpecs(o).map((t) => t.function.name);
    expect(names({ hasSearch: false, allowAskUser: false })).not.toContain("search_web");
    expect(names({ hasSearch: false, allowAskUser: false })).not.toContain("ask_user");
    expect(names({ hasSearch: true, allowAskUser: true })).toEqual(expect.arrayContaining(["search_web", "ask_user", "search_catalog", "verify_candidates", "finish"]));
  });
});
