// Test doubles for the agent runtime: a scripted model and in-memory tools.
import type { ChatRequest, ChatResult, LLM, ToolCall } from "./llm";
import { ORCHESTRATOR_SYSTEM, PLANNER_SYSTEM, VERIFIER_SYSTEM } from "./prompts";
import type { CatalogClient, CatalogEntry } from "./tools/catalog";
import type { PageContent, PageReader } from "./tools/page";
import type { SearchProvider, WebHit } from "./tools/search";

export type Role = "planner" | "verifier" | "orchestrator";

export function roleOf(req: ChatRequest): Role {
  const system = req.messages[0]?.content ?? "";
  if (system === PLANNER_SYSTEM) return "planner";
  if (system === VERIFIER_SYSTEM) return "verifier";
  if (system === ORCHESTRATOR_SYSTEM) return "orchestrator";
  throw new Error("unknown role");
}

let callSeq = 0;
export function call(name: string, args: Record<string, unknown>): ToolCall {
  return { id: `call_${++callSeq}`, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

export function reply(toolCalls: ToolCall[], content: string | null = null): ChatResult {
  return { content, toolCalls, usage: { inputTokens: 100, cachedInputTokens: 60, outputTokens: 20 } };
}

export function json(value: unknown): ChatResult {
  return { content: JSON.stringify(value), toolCalls: [], usage: { inputTokens: 50, cachedInputTokens: 0, outputTokens: 30 } };
}

export type Script = {
  planner?: (req: ChatRequest) => ChatResult;
  verifier?: (req: ChatRequest) => ChatResult;
  /** One entry per orchestrator step; receives the request so tests can read ids from the state block. */
  steps: Array<(req: ChatRequest) => ChatResult>;
};

export function scriptedLLM(script: Script): LLM & { requests: Array<{ role: Role; req: ChatRequest }> } {
  const requests: Array<{ role: Role; req: ChatRequest }> = [];
  let step = 0;
  return {
    model: "scripted",
    requests,
    async chat(req) {
      const role = roleOf(req);
      requests.push({ role, req });
      if (role === "planner") return script.planner?.(req) ?? json({ targetKind: "unknown", clues: [], queries: [], suspects: [], catalogs: [] });
      if (role === "verifier") return script.verifier?.(req) ?? json({ sameEntity: true, checks: [] });
      const next = script.steps[step++];
      return next ? next(req) : reply([call("finish", { summary: "脚本结束" })]);
    },
  };
}

export function fakeSearch(results: Record<string, WebHit[]>): SearchProvider & { queries: string[] } {
  const queries: string[] = [];
  return {
    id: "tavily",
    queries,
    async search(query) {
      queries.push(query);
      return results[query] ?? [];
    },
  };
}

export function fakeCatalogs(results: Record<string, CatalogEntry[]>): CatalogClient {
  return {
    async search(catalog, query) {
      return results[`${catalog}:${query}`] ?? [];
    },
  };
}

export function fakePages(pages: Record<string, PageContent>): PageReader & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async read(url) {
      reads.push(url);
      const page = pages[url];
      if (!page) throw new Error("HTTP 404");
      return page;
    },
  };
}

export { stableId } from "./text";
export { canonicalUrl } from "./text";
