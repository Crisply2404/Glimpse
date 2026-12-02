import { z } from "zod";

import type { Session } from "./types";

// The browser owns the session and sends it back on every run, so the server
// validates its shape and size like any other untrusted input.

const kind = z.enum(["game", "movie", "tv", "book", "software", "website", "music", "product", "other", "unknown"]);
const verdict = z.enum(["consistent", "inconsistent", "unknown"]);
const status = z.enum(["idle", "running", "needs_input", "solved", "exhausted", "confirmed", "error"]);
const s = (max: number) => z.string().max(max);

const clue = z.object({
  id: s(64),
  text: s(200).min(1),
  polarity: z.enum(["include", "exclude"]),
  weight: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  origin: z.enum(["user", "derived", "answer"]),
});

const source = z.object({
  id: s(64),
  kind: z.enum(["search", "page", "catalog"]),
  url: s(2000),
  title: s(300),
  text: s(7000),
  origin: s(40),
  imageUrl: s(2000).optional(),
});

const check = z.object({
  clueId: s(64),
  verdict,
  quote: s(300).optional(),
  sourceId: s(64).optional(),
  note: s(300),
});

const candidate = z.object({
  id: s(64),
  name: s(200).min(1),
  aliases: z.array(s(200)).max(12),
  kind: kind.optional(),
  year: s(20).optional(),
  url: s(2000).optional(),
  imageUrl: s(2000).optional(),
  summary: s(400).optional(),
  sourceIds: z.array(s(64)).max(60),
  checks: z.record(s(64), check),
  status: z.enum(["active", "rejected"]),
  rejectedBy: z.enum(["user", "agent"]).optional(),
  rejectedReason: s(300).optional(),
  foundAtStep: z.number().int().min(0).max(1000),
});

const usage = z.object({
  llmCalls: z.number(),
  inputTokens: z.number(),
  // 浏览器里保存的旧会话没有这一项
  cachedInputTokens: z.number().default(0),
  outputTokens: z.number(),
  searches: z.number(),
  pageReads: z.number(),
  catalogLookups: z.number(),
});

const runRecord = z.object({
  id: s(64),
  startedAt: s(40),
  endedAt: s(40).optional(),
  steps: z.number(),
  status,
  stopReason: s(400),
  usage,
  costUsd: z.number().optional(),
});

export const sessionSchema = z.object({
  version: z.literal(2),
  id: s(64),
  createdAt: s(40),
  updatedAt: s(40),
  description: s(1000).min(1),
  targetKind: kind,
  clues: z.array(clue).max(30),
  candidates: z.array(candidate).max(60),
  sources: z.record(s(64), source).refine((r) => Object.keys(r).length <= 120, "来源太多"),
  queriesTried: z.array(s(260)).max(200),
  notes: z.array(s(300)).max(20),
  status,
  pendingQuestion: z.object({ question: s(300), options: z.array(s(100)).max(6), askedAt: s(40) }).optional(),
  confirmedCandidateId: s(64).optional(),
  runs: z.array(runRecord).max(30),
});

export const runRequestSchema = z.object({
  session: sessionSchema,
  instruction: s(500).optional(),
  maxSteps: z.number().int().min(1).max(20).optional(),
});

export type RunRequest = { session: Session; instruction?: string; maxSteps?: number };

export function parseRunRequest(input: unknown): RunRequest {
  return runRequestSchema.parse(input) as RunRequest;
}

export const feedbackSchema = z.object({
  description: s(1000).min(1),
  clues: z.array(z.object({ text: s(200), polarity: z.enum(["include", "exclude"]) })).max(30),
  answer: s(200).min(1),
  aliases: z.array(s(200)).max(12).default([]),
  kind,
  url: s(2000).optional(),
  foundRank: z.number().int().min(0).max(100).optional(),
});
