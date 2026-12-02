// Domain model shared by the agent runtime, the HTTP API, the UI, the eval
// runner and the MCP server. Everything here is plain JSON so a session can be
// streamed to the browser, stored in localStorage and sent back to resume.

export type TargetKind =
  | "game"
  | "movie"
  | "tv"
  | "book"
  | "software"
  | "website"
  | "music"
  | "product"
  | "other"
  | "unknown";

export type Polarity = "include" | "exclude";

/** Where a clue came from. Derived clues are the planner's split of the free-text description. */
export type ClueOrigin = "user" | "derived" | "answer";

export type Clue = {
  id: string;
  text: string;
  polarity: Polarity;
  /** 1 = vague memory, 3 = certain. */
  weight: 1 | 2 | 3;
  origin: ClueOrigin;
};

export type SourceKind = "search" | "page" | "catalog";

/** A piece of text the agent has actually seen. Every quote must be found in one of these. */
export type Source = {
  id: string;
  kind: SourceKind;
  url: string;
  title: string;
  text: string;
  /** Catalog name, search provider or "page". */
  origin: string;
  imageUrl?: string;
};

/** How a candidate relates to one clue, from the user's point of view. */
export type Verdict = "consistent" | "inconsistent" | "unknown";

export type ClueCheck = {
  clueId: string;
  verdict: Verdict;
  /** Verbatim span from `sourceId`'s text; required for any non-unknown verdict. */
  quote?: string;
  sourceId?: string;
  note: string;
};

export type CandidateStatus = "active" | "rejected";

export type Candidate = {
  id: string;
  name: string;
  aliases: string[];
  kind?: TargetKind;
  year?: string;
  /** Canonical page (store page, Wikipedia, homepage, repo). */
  url?: string;
  imageUrl?: string;
  summary?: string;
  sourceIds: string[];
  checks: Record<string, ClueCheck>;
  status: CandidateStatus;
  rejectedBy?: "user" | "agent";
  rejectedReason?: string;
  foundAtStep: number;
};

export type SessionStatus = "idle" | "running" | "needs_input" | "solved" | "exhausted" | "confirmed" | "error";

export type PendingQuestion = {
  question: string;
  options: string[];
  askedAt: string;
};

export type Usage = {
  llmCalls: number;
  inputTokens: number;
  /** inputTokens 里命中服务商上下文缓存的部分。 */
  cachedInputTokens: number;
  outputTokens: number;
  searches: number;
  pageReads: number;
  catalogLookups: number;
};

export type RunRecord = {
  id: string;
  startedAt: string;
  endedAt?: string;
  steps: number;
  status: SessionStatus;
  stopReason: string;
  usage: Usage;
  costUsd?: number;
};

export type Session = {
  version: 2;
  id: string;
  createdAt: string;
  updatedAt: string;
  description: string;
  targetKind: TargetKind;
  clues: Clue[];
  candidates: Candidate[];
  sources: Record<string, Source>;
  queriesTried: string[];
  /** The agent's own short working notes, carried across runs (session memory). */
  notes: string[];
  status: SessionStatus;
  pendingQuestion?: PendingQuestion;
  confirmedCandidateId?: string;
  runs: RunRecord[];
};

/** Derived ranking view. Never stored; recomputed from checks with `rankCandidates`. */
export type RankedCandidate = Candidate & {
  score: number;
  confidence: number;
  coverage: number;
  rank: number;
};

export type Span = {
  id: string;
  parentId?: string;
  kind: "run" | "step" | "llm" | "tool" | "verifier";
  name: string;
  startMs: number;
  endMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  error?: string;
  attrs?: Record<string, string | number | boolean>;
};

export type ToolActivity = {
  callId: string;
  step: number;
  name: string;
  args: Record<string, unknown>;
  status: "running" | "ok" | "error";
  summary?: string;
  ms?: number;
};

export type AgentEvent =
  | { type: "run_started"; runId: string; at: string }
  | { type: "plan"; targetKind: TargetKind; clues: Clue[]; queries: string[] }
  | { type: "step"; step: number; thought?: string }
  | { type: "tool"; activity: ToolActivity }
  | { type: "session"; session: Session }
  | { type: "span"; span: Span }
  | { type: "question"; question: PendingQuestion }
  | { type: "done"; session: Session; run: RunRecord; spans: Span[] }
  | { type: "error"; message: string };
