import { rankCandidates } from "./scoring";
import { canonicalUrl, cleanupName, clampText, quoteAppearsIn, randomId, sameName, stableId } from "./text";
import type { Candidate, Clue, ClueCheck, Polarity, Session, Source, TargetKind, Verdict } from "./types";

const MAX_SOURCES = 80;
const MAX_SOURCE_TEXT = 6000;
const MAX_CANDIDATES = 40;
const MAX_NOTES = 12;

export function createSession(description: string, now = new Date()): Session {
  const at = now.toISOString();
  return {
    version: 2,
    id: randomId("ses"),
    createdAt: at,
    updatedAt: at,
    description: description.trim(),
    targetKind: "unknown",
    clues: [],
    candidates: [],
    sources: {},
    queriesTried: [],
    notes: [],
    status: "idle",
    runs: [],
  };
}

export function touch(session: Session) {
  session.updatedAt = new Date().toISOString();
}

export function addClue(session: Session, input: { text: string; polarity?: Polarity; weight?: number; origin?: Clue["origin"] }) {
  const text = clampText(input.text.replace(/\s+/g, " "), 160);
  if (!text) return null;
  const polarity = input.polarity ?? "include";
  const existing = session.clues.find((c) => c.text === text && c.polarity === polarity);
  if (existing) return existing;
  const weight = Math.max(1, Math.min(3, Math.round(input.weight ?? 2))) as Clue["weight"];
  const clue: Clue = { id: stableId("clue", `${polarity}:${text}`), text, polarity, weight, origin: input.origin ?? "user" };
  session.clues.push(clue);
  return clue;
}

export function removeClue(session: Session, clueId: string) {
  session.clues = session.clues.filter((c) => c.id !== clueId);
  for (const cand of session.candidates) delete cand.checks[clueId];
}

export function addSource(session: Session, input: Omit<Source, "id" | "text"> & { text: string }): Source {
  const url = canonicalUrl(input.url) || input.url;
  const id = stableId("src", `${input.kind}:${url}`);
  const text = clampText(input.text, MAX_SOURCE_TEXT);
  const existing = session.sources[id];
  if (existing) {
    // A full page read supersedes a search snippet of the same URL.
    if (text.length > existing.text.length) existing.text = text;
    if (!existing.imageUrl && input.imageUrl) existing.imageUrl = input.imageUrl;
    return existing;
  }
  const source: Source = { ...input, id, url, text, title: clampText(input.title || url, 200) };
  session.sources[id] = source;
  pruneSources(session);
  return source;
}

function referencedSourceIds(session: Session) {
  const ids = new Set<string>();
  for (const c of session.candidates) {
    c.sourceIds.forEach((id) => ids.add(id));
    Object.values(c.checks).forEach((ch) => ch.sourceId && ids.add(ch.sourceId));
  }
  return ids;
}

/** Keep the session small enough to round-trip through the browser: drop the oldest unreferenced sources. */
function pruneSources(session: Session) {
  const ids = Object.keys(session.sources);
  if (ids.length <= MAX_SOURCES) return;
  const keep = referencedSourceIds(session);
  for (const id of ids) {
    if (Object.keys(session.sources).length <= MAX_SOURCES) break;
    if (!keep.has(id)) delete session.sources[id];
  }
}

export function findSourceByUrl(session: Session, url: string) {
  const key = canonicalUrl(url);
  if (!key) return undefined;
  const all = Object.values(session.sources).filter((s) => s.url === key);
  return all.sort((a, b) => b.text.length - a.text.length)[0];
}

export type CandidateInput = {
  name: string;
  aliases?: string[];
  kind?: TargetKind;
  year?: string;
  url?: string;
  imageUrl?: string;
  summary?: string;
  sourceIds: string[];
};

export function findCandidate(session: Session, input: { name: string; aliases?: string[]; url?: string }) {
  const url = input.url ? canonicalUrl(input.url) : "";
  const names = [input.name, ...(input.aliases ?? [])].filter(Boolean);
  return session.candidates.find((c) => {
    if (url && c.url && canonicalUrl(c.url) === url) return true;
    const theirs = [c.name, ...c.aliases];
    return names.some((n) => theirs.some((t) => sameName(n, t)));
  });
}

export type AddCandidateResult =
  | { ok: true; candidate: Candidate; merged: boolean }
  | { ok: false; error: string };

export function addCandidate(session: Session, input: CandidateInput, step: number): AddCandidateResult {
  const name = cleanupName(input.name);
  if (!name) return { ok: false, error: "候选名为空" };
  const sourceIds = input.sourceIds.filter((id) => session.sources[id]);
  if (!sourceIds.length) return { ok: false, error: `「${name}」没有引用任何已看到的来源（sourceIds 无效），不能凭空提名` };

  const aliases = [...new Set((input.aliases ?? []).map(cleanupName).filter((a) => a && a !== name))].slice(0, 8);
  const existing = findCandidate(session, { name, aliases, url: input.url });
  if (existing) {
    existing.aliases = [...new Set([...existing.aliases, ...aliases, ...(name !== existing.name ? [name] : [])])].slice(0, 10);
    existing.sourceIds = [...new Set([...existing.sourceIds, ...sourceIds])];
    existing.url ??= input.url ? canonicalUrl(input.url) : undefined;
    existing.imageUrl ??= input.imageUrl;
    existing.year ??= input.year;
    existing.kind ??= input.kind;
    existing.summary ??= input.summary ? clampText(input.summary, 280) : undefined;
    return { ok: true, candidate: existing, merged: true };
  }

  if (session.candidates.filter((c) => c.status === "active").length >= MAX_CANDIDATES) {
    return { ok: false, error: `候选池已满（${MAX_CANDIDATES}），先排除不可能的再加` };
  }

  const candidate: Candidate = {
    id: stableId("cand", `${name}:${input.url ?? ""}`),
    name,
    aliases,
    kind: input.kind,
    year: input.year ? clampText(String(input.year), 20) : undefined,
    url: input.url ? canonicalUrl(input.url) || undefined : undefined,
    imageUrl: input.imageUrl,
    summary: input.summary ? clampText(input.summary, 280) : undefined,
    sourceIds,
    checks: {},
    status: "active",
    foundAtStep: step,
  };
  session.candidates.push(candidate);
  return { ok: true, candidate, merged: false };
}

export type CheckInput = { clueId: string; verdict: Verdict; quote?: string; sourceId?: string; note?: string };

export type ApplyChecksResult = { accepted: number; downgraded: Array<{ clueId: string; why: string }> };

/**
 * The hallucination guard. A verdict other than "unknown" survives only if
 * its quote is found verbatim in the cited source's text; otherwise it is
 * downgraded to "unknown" and the reason is reported back to the model.
 */
export function applyChecks(session: Session, candidateId: string, checks: CheckInput[]): ApplyChecksResult {
  const candidate = session.candidates.find((c) => c.id === candidateId);
  const result: ApplyChecksResult = { accepted: 0, downgraded: [] };
  if (!candidate) return result;

  for (const input of checks) {
    if (!session.clues.some((c) => c.id === input.clueId)) continue;
    const note = clampText(input.note ?? "", 200);
    let check: ClueCheck = { clueId: input.clueId, verdict: input.verdict, note };

    if (input.verdict !== "unknown") {
      const source = input.sourceId ? session.sources[input.sourceId] : undefined;
      const quote = (input.quote ?? "").trim();
      let why = "";
      if (!source) why = "引用的来源不存在";
      else if (!quote) why = "没有给出原文引用";
      else if (!quoteAppearsIn(source.text, quote)) why = "引用在原文里找不到";

      if (why) {
        result.downgraded.push({ clueId: input.clueId, why });
        check = { clueId: input.clueId, verdict: "unknown", note: clampText(`${note}（${why}，不计分）`, 200) };
      } else {
        check = { ...check, quote: clampText(quote, 240), sourceId: source!.id };
        if (!candidate.sourceIds.includes(source!.id)) candidate.sourceIds.push(source!.id);
        result.accepted += 1;
      }
    }

    const previous = candidate.checks[input.clueId];
    // Never let a later "unknown" erase a verified verdict.
    if (check.verdict === "unknown" && previous && previous.verdict !== "unknown") continue;
    candidate.checks[input.clueId] = check;
  }
  return result;
}

export function rejectCandidate(session: Session, candidateId: string, by: "user" | "agent", reason: string) {
  const candidate = session.candidates.find((c) => c.id === candidateId);
  if (!candidate) return false;
  candidate.status = "rejected";
  candidate.rejectedBy = by;
  candidate.rejectedReason = clampText(reason, 200);
  if (session.confirmedCandidateId === candidateId) session.confirmedCandidateId = undefined;
  return true;
}

export function restoreCandidate(session: Session, candidateId: string) {
  const candidate = session.candidates.find((c) => c.id === candidateId);
  if (!candidate) return false;
  candidate.status = "active";
  candidate.rejectedBy = undefined;
  candidate.rejectedReason = undefined;
  return true;
}

export function addNote(session: Session, note: string) {
  const text = clampText(note, 200);
  if (!text) return;
  session.notes = [...session.notes.filter((n) => n !== text), text].slice(-MAX_NOTES);
}

/** What the browser needs to render, without the full source texts. */
export function forDisplay(session: Session): Session {
  const sources: Record<string, Source> = {};
  for (const [id, s] of Object.entries(session.sources)) sources[id] = { ...s, text: clampText(s.text, 400) };
  return { ...session, sources };
}

const VERDICT_MARK: Record<Verdict, string> = { consistent: "✓", inconsistent: "✗", unknown: "?" };

/**
 * The belief state, rendered as a compact block that is re-injected every
 * step. Older tool outputs are dropped from the transcript; this is what the
 * orchestrator keeps knowing.
 */
export function digest(session: Session) {
  const lines: string[] = [];
  lines.push(`用户原话：${session.description}`);
  lines.push(`目标类型（猜测）：${session.targetKind}`);
  lines.push("线索（id | 极性 | 确定度1-3 | 内容）：");
  for (const c of session.clues) {
    lines.push(`- ${c.id} | ${c.polarity === "include" ? "是" : "不是"} | ${c.weight} | ${c.text}`);
  }

  const ranked = rankCandidates(session);
  if (ranked.length) {
    lines.push("候选（按置信度排序；✓一致 ✗矛盾 ?未核对）：");
    for (const c of ranked.slice(0, 15)) {
      const marks = session.clues.map((cl) => `${VERDICT_MARK[c.checks[cl.id]?.verdict ?? "unknown"]}${cl.id.slice(-4)}`).join(" ");
      const meta = [c.kind, c.year].filter(Boolean).join(", ");
      lines.push(`- ${c.id} ${c.name}${meta ? ` (${meta})` : ""} 置信 ${(c.confidence * 100).toFixed(0)}% | ${marks} | 来源 ${c.sourceIds.length}${c.url ? ` | ${c.url}` : ""}`);
    }
    if (ranked.length > 15) lines.push(`- ……另有 ${ranked.length - 15} 个低置信候选`);
  } else {
    lines.push("候选：暂无");
  }

  const rejected = session.candidates.filter((c) => c.status === "rejected");
  if (rejected.length) {
    lines.push("已排除（不要再提名）：");
    for (const c of rejected.slice(-15)) lines.push(`- ${c.name}（${c.rejectedBy === "user" ? "用户说不是" : "agent"}：${c.rejectedReason ?? ""}）`);
  }

  if (session.queriesTried.length) lines.push(`已试过的搜索：${session.queriesTried.slice(-20).join(" ｜ ")}`);
  if (session.notes.length) lines.push(`工作笔记：\n${session.notes.map((n) => `- ${n}`).join("\n")}`);
  return lines.join("\n");
}
