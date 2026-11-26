import { describe, expect, it } from "vitest";

import { addCandidate, addClue, addSource, applyChecks, createSession, digest, forDisplay, removeClue } from "./session";

function base() {
  const s = createSession("一个横版黑白剪影风格的解谜游戏，小男孩被巨型蜘蛛追");
  const clue = addClue(s, { text: "黑白剪影画风", weight: 3 })!;
  const src = addSource(s, {
    kind: "catalog",
    origin: "steam",
    url: "https://store.steampowered.com/app/48000/?utm_source=x",
    title: "LIMBO",
    text: "LIMBO — Uncertain of his sister's fate, a boy enters LIMBO. Monochrome, silhouetted visuals and a giant spider.",
  });
  return { s, clue, src };
}

describe("addCandidate", () => {
  it("refuses candidates that cite no source the agent has seen", () => {
    const { s } = base();
    const res = addCandidate(s, { name: "Limbo", sourceIds: ["src_made_up"] }, 1);
    expect(res.ok).toBe(false);
  });

  it("merges the same entity found under a different name or URL form", () => {
    const { s, src } = base();
    const a = addCandidate(s, { name: "LIMBO", sourceIds: [src.id], url: "https://store.steampowered.com/app/48000" }, 1);
    const b = addCandidate(s, { name: "Limbo (video game)", sourceIds: [src.id] }, 2);
    const c = addCandidate(s, { name: "地狱边境", aliases: ["Limbo"], sourceIds: [src.id], url: "https://www.store.steampowered.com/app/48000/" }, 3);
    expect(a.ok && b.ok && c.ok).toBe(true);
    expect(s.candidates).toHaveLength(1);
    expect(s.candidates[0].aliases).toContain("地狱边境");
  });

  it("keeps different works with a shared prefix apart", () => {
    const { s, src } = base();
    addCandidate(s, { name: "Puddle", sourceIds: [src.id] }, 1);
    addCandidate(s, { name: "Puddle Knights", sourceIds: [src.id] }, 1);
    expect(s.candidates.map((c) => c.name)).toEqual(["Puddle", "Puddle Knights"]);
  });

  it("strips tracking params from source URLs", () => {
    const { src } = base();
    expect(src.url).toBe("https://store.steampowered.com/app/48000");
  });
});

describe("applyChecks", () => {
  it("keeps a verdict only when its quote is in the cited source", () => {
    const { s, clue, src } = base();
    const res = addCandidate(s, { name: "Limbo", sourceIds: [src.id] }, 1);
    if (!res.ok) throw new Error();
    const out = applyChecks(s, res.candidate.id, [{ clueId: clue.id, verdict: "consistent", quote: "Monochrome, silhouetted visuals", sourceId: src.id }]);
    expect(out.accepted).toBe(1);
    expect(res.candidate.checks[clue.id].verdict).toBe("consistent");
  });

  it("downgrades invented quotes to unknown and says why", () => {
    const { s, clue, src } = base();
    const res = addCandidate(s, { name: "Limbo", sourceIds: [src.id] }, 1);
    if (!res.ok) throw new Error();
    const out = applyChecks(s, res.candidate.id, [{ clueId: clue.id, verdict: "consistent", quote: "black and white shadow art style", sourceId: src.id }]);
    expect(out.downgraded).toEqual([{ clueId: clue.id, why: "引用在原文里找不到" }]);
    expect(res.candidate.checks[clue.id].verdict).toBe("unknown");
  });

  it("does not let a later unknown erase a verified verdict", () => {
    const { s, clue, src } = base();
    const res = addCandidate(s, { name: "Limbo", sourceIds: [src.id] }, 1);
    if (!res.ok) throw new Error();
    applyChecks(s, res.candidate.id, [{ clueId: clue.id, verdict: "consistent", quote: "Monochrome, silhouetted visuals", sourceId: src.id }]);
    applyChecks(s, res.candidate.id, [{ clueId: clue.id, verdict: "unknown", note: "没看到" }]);
    expect(res.candidate.checks[clue.id].verdict).toBe("consistent");
  });
});

describe("session housekeeping", () => {
  it("removing a clue removes its checks", () => {
    const { s, clue, src } = base();
    const res = addCandidate(s, { name: "Limbo", sourceIds: [src.id] }, 1);
    if (!res.ok) throw new Error();
    applyChecks(s, res.candidate.id, [{ clueId: clue.id, verdict: "consistent", quote: "Monochrome, silhouetted visuals", sourceId: src.id }]);
    removeClue(s, clue.id);
    expect(res.candidate.checks[clue.id]).toBeUndefined();
  });

  it("caps sources but keeps the ones candidates cite", () => {
    const { s, src } = base();
    addCandidate(s, { name: "Limbo", sourceIds: [src.id] }, 1);
    for (let i = 0; i < 120; i++) addSource(s, { kind: "search", origin: "tavily", url: `https://example.com/${i}`, title: `r${i}`, text: "x" });
    expect(Object.keys(s.sources).length).toBeLessThanOrEqual(80);
    expect(s.sources[src.id]).toBeDefined();
  });

  it("digest lists clues, candidates and rejections for the orchestrator", () => {
    const { s, src } = base();
    addCandidate(s, { name: "Limbo", sourceIds: [src.id] }, 1);
    const text = digest(s);
    expect(text).toContain("黑白剪影画风");
    expect(text).toContain("Limbo");
  });

  it("forDisplay trims source texts for the browser", () => {
    const { s } = base();
    addSource(s, { kind: "page", origin: "html", url: "https://example.com/long", title: "long", text: "a".repeat(5000) });
    const shown = forDisplay(s);
    expect(Object.values(shown.sources).every((x) => x.text.length <= 400)).toBe(true);
    expect(Object.values(s.sources).some((x) => x.text.length > 400)).toBe(true);
  });
});
