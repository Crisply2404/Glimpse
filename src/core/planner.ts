import type { LLM } from "./llm";
import { parseJsonObject } from "./llm";
import { PLANNER_SYSTEM } from "./prompts";
import { addClue } from "./session";
import { clampText } from "./text";
import { CATALOGS, type CatalogId } from "./tools/catalog";
import type { Clue, Session, TargetKind } from "./types";

const KINDS: TargetKind[] = ["game", "movie", "tv", "book", "software", "website", "music", "product", "other", "unknown"];

export type Plan = {
  targetKind: TargetKind;
  clues: Clue[];
  queries: string[];
  suspects: Array<{ name: string; why: string }>;
  catalogs: CatalogId[];
};

type RawPlan = {
  targetKind?: string;
  clues?: Array<{ text?: string; polarity?: string; weight?: number }>;
  queries?: string[];
  suspects?: Array<{ name?: string; why?: string }>;
  catalogs?: string[];
};

/**
 * Turn the free-text memory into atomic, checkable clues and a first search
 * plan. Runs once per session; later runs reuse the clues the user has edited.
 */
export async function plan(session: Session, llm: LLM, signal?: AbortSignal): Promise<{ plan: Plan; usage: { inputTokens: number; outputTokens: number } }> {
  const userClues = session.clues.filter((c) => c.origin !== "derived");
  const user = [
    `用户原话：${session.description}`,
    userClues.length ? `用户另外给出的线索：\n${userClues.map((c) => `- ${c.polarity === "include" ? "是" : "不是"}：${c.text}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const res = await llm.chat({
    messages: [
      { role: "system", content: PLANNER_SYSTEM },
      { role: "user", content: user },
    ],
    json: true,
    signal,
  });
  const raw = parseJsonObject<RawPlan>(res.content);

  const targetKind = KINDS.includes(raw.targetKind as TargetKind) ? (raw.targetKind as TargetKind) : "unknown";
  session.targetKind = targetKind;

  for (const c of raw.clues ?? []) {
    if (!c?.text) continue;
    addClue(session, {
      text: c.text,
      polarity: c.polarity === "exclude" ? "exclude" : "include",
      weight: typeof c.weight === "number" ? c.weight : 2,
      origin: "derived",
    });
  }
  // If the model returned nothing usable, the whole description becomes one clue.
  if (!session.clues.length) addClue(session, { text: session.description, weight: 2, origin: "derived" });

  return {
    plan: {
      targetKind,
      clues: session.clues,
      queries: (raw.queries ?? []).filter((q) => typeof q === "string" && q.trim()).map((q) => clampText(q, 120)).slice(0, 5),
      suspects: (raw.suspects ?? [])
        .filter((s) => s?.name)
        .map((s) => ({ name: clampText(String(s.name), 80), why: clampText(String(s.why ?? ""), 160) }))
        .slice(0, 5),
      catalogs: (raw.catalogs ?? []).filter((c): c is CatalogId => (CATALOGS as readonly string[]).includes(c)).slice(0, 3),
    },
    usage: res.usage,
  };
}
