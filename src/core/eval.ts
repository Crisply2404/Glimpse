import { namesMatch } from "./text";
import type { TargetKind } from "./types";

export type EvalCase = {
  id: string;
  kind: TargetKind;
  lang?: string;
  description: string;
  clues?: Array<{ text: string; polarity: "include" | "exclude" }>;
  answers: string[];
};

export type CaseResult = {
  id: string;
  kind: TargetKind;
  /** 1-based rank of the first correct answer, 0 if absent. */
  rank: number;
  top: string[];
  status?: string;
  steps?: number;
  llmCalls?: number;
  tokens?: number;
  searches?: number;
  ms: number;
  costUsd?: number;
  error?: string;
};

export function parseCases(jsonl: string): EvalCase[] {
  return jsonl
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as EvalCase);
}

/** A ranked entry is correct when its name or any alias matches any accepted answer. */
export function rankOfAnswer(ranked: Array<{ name: string; aliases?: string[] }>, answers: string[]) {
  const i = ranked.findIndex((c) => [c.name, ...(c.aliases ?? [])].some((n) => answers.some((a) => namesMatch(n, a))));
  return i + 1;
}

/** For plain search: the first result whose title or snippet mentions an answer. */
export function rankInText(texts: string[], answers: string[]) {
  const lower = texts.map((t) => t.toLowerCase());
  const i = lower.findIndex((t) => answers.some((a) => a.length >= 3 && t.includes(a.toLowerCase())));
  return i + 1;
}

export type Summary = {
  n: number;
  hit1: number;
  hit3: number;
  hit5: number;
  mrr: number;
  errors: number;
  avgMs: number;
  avgSteps?: number;
  avgLlmCalls?: number;
  avgTokens?: number;
  avgSearches?: number;
  totalCostUsd?: number;
  byKind: Record<string, { n: number; hit1: number; hit5: number }>;
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const defined = (xs: Array<number | undefined>) => xs.filter((x): x is number => typeof x === "number");

export function summarize(results: CaseResult[]): Summary {
  const n = results.length;
  const at = (k: number) => (n ? results.filter((r) => r.rank > 0 && r.rank <= k).length / n : 0);
  const byKind: Summary["byKind"] = {};
  for (const r of results) {
    const k = (byKind[r.kind] ??= { n: 0, hit1: 0, hit5: 0 });
    k.n += 1;
    if (r.rank === 1) k.hit1 += 1;
    if (r.rank > 0 && r.rank <= 5) k.hit5 += 1;
  }
  const steps = defined(results.map((r) => r.steps));
  const costs = defined(results.map((r) => r.costUsd));
  return {
    n,
    hit1: at(1),
    hit3: at(3),
    hit5: at(5),
    mrr: n ? mean(results.map((r) => (r.rank > 0 ? 1 / r.rank : 0))) : 0,
    errors: results.filter((r) => r.error).length,
    avgMs: mean(results.map((r) => r.ms)),
    avgSteps: steps.length ? mean(steps) : undefined,
    avgLlmCalls: steps.length ? mean(defined(results.map((r) => r.llmCalls))) : undefined,
    avgTokens: steps.length ? mean(defined(results.map((r) => r.tokens))) : undefined,
    avgSearches: steps.length ? mean(defined(results.map((r) => r.searches))) : undefined,
    totalCostUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : undefined,
    byKind,
  };
}

const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

export function summaryTable(rows: Array<{ label: string; summary: Summary }>) {
  const head = "| 方法 | 样本 | Hit@1 | Hit@3 | Hit@5 | MRR | 平均耗时 | 平均步数 | 平均 token | 出错 |";
  const sep = "|---|---|---|---|---|---|---|---|---|---|";
  const body = rows.map(({ label, summary: s }) =>
    [
      label,
      s.n,
      pct(s.hit1),
      pct(s.hit3),
      pct(s.hit5),
      s.mrr.toFixed(2),
      `${(s.avgMs / 1000).toFixed(1)}s`,
      s.avgSteps !== undefined ? s.avgSteps.toFixed(1) : "-",
      s.avgTokens !== undefined ? `${(s.avgTokens / 1000).toFixed(1)}k` : "-",
      s.errors,
    ].join(" | "),
  );
  return [head, sep, ...body.map((b) => `| ${b} |`)].join("\n");
}
