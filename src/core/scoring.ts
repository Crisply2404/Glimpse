import type { Candidate, Clue, RankedCandidate, Session, Verdict } from "./types";

// Ranking is computed from the clue × candidate evidence matrix, never asked
// from the model. The model only says "this quote supports / contradicts this
// clue"; the harness checks the quote exists and this file turns verified
// verdicts into a score. Same matrix in, same ranking out.

const VERDICT_VALUE: Record<Verdict, number> = {
  consistent: 1,
  inconsistent: -1.6,
  unknown: 0,
};

/** Having a canonical page (store, wiki, repo, homepage) is weak evidence the thing exists. */
const GROUNDED_BONUS = 0.5;

/** Softmax temperature: lower = more cautious confidence. */
const TEMPERATURE = 0.5;

/**
 * Logit of "the answer is something we have not found yet". It grows with the
 * total clue weight so a candidate has to explain a good share of the memory
 * before it beats the unexplored remainder.
 */
const NONE_SHARE = 0.45;

export function clueWeight(clue: Pick<Clue, "weight">) {
  return clue.weight;
}

export function rawScore(candidate: Candidate, clues: Clue[]) {
  let score = candidate.url ? GROUNDED_BONUS : 0;
  let checked = 0;
  for (const clue of clues) {
    const check = candidate.checks[clue.id];
    const verdict = check?.verdict ?? "unknown";
    if (verdict !== "unknown") checked += 1;
    score += clueWeight(clue) * VERDICT_VALUE[verdict];
  }
  return { score, coverage: clues.length ? checked / clues.length : 0 };
}

export function noneLogit(clues: Clue[]) {
  return NONE_SHARE * clues.reduce((sum, c) => sum + clueWeight(c), 0);
}

export function rankCandidates(session: Pick<Session, "candidates" | "clues">): RankedCandidate[] {
  const active = session.candidates.filter((c) => c.status === "active");
  const scored = active.map((c) => ({ c, ...rawScore(c, session.clues) }));

  const none = noneLogit(session.clues) * TEMPERATURE;
  const logits = scored.map((s) => s.score * TEMPERATURE);
  const max = Math.max(none, ...logits);
  const denom = Math.exp(none - max) + logits.reduce((sum, l) => sum + Math.exp(l - max), 0);

  return scored
    .map((s, i) => ({
      ...s.c,
      score: Math.round(s.score * 10) / 10,
      coverage: s.coverage,
      confidence: Math.exp(logits[i] - max) / denom,
      rank: 0,
    }))
    .sort((a, b) => b.confidence - a.confidence || b.coverage - a.coverage || a.foundAtStep - b.foundAtStep)
    .map((c, i) => ({ ...c, rank: i + 1 }));
}

export type Assessment = {
  solved: boolean;
  top?: RankedCandidate;
  margin: number;
  reason: string;
};

export const SOLVE_CONFIDENCE = 0.7;
const SOLVE_COVERAGE = 0.5;

/** Whether the harness may stop: one candidate clearly explains the memory and nothing strong contradicts it. */
export function assess(session: Pick<Session, "candidates" | "clues">): Assessment {
  const ranked = rankCandidates(session);
  const [top, second] = ranked;
  if (!top) return { solved: false, margin: 0, reason: "还没有候选" };

  const margin = top.confidence - (second?.confidence ?? 0);
  const hardConflict = session.clues.some((clue) => clue.weight === 3 && top.checks[clue.id]?.verdict === "inconsistent");

  if (hardConflict) return { solved: false, top, margin, reason: `「${top.name}」与一条确定的线索冲突` };
  if (top.coverage < SOLVE_COVERAGE) return { solved: false, top, margin, reason: `「${top.name}」核对过的线索还不到一半` };
  if (top.confidence < SOLVE_CONFIDENCE) return { solved: false, top, margin, reason: `最高置信度 ${(top.confidence * 100).toFixed(0)}%，还不够` };
  return { solved: true, top, margin, reason: `「${top.name}」置信度 ${(top.confidence * 100).toFixed(0)}%` };
}
