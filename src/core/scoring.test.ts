import { describe, expect, it } from "vitest";

import { assess, rankCandidates } from "./scoring";
import { addCandidate, addClue, addSource, applyChecks, createSession } from "./session";
import type { Session, Verdict } from "./types";

function setup() {
  const s = createSession("手机上倾斜屏幕控制一滩水的解谜游戏，不是像素风");
  const mobile = addClue(s, { text: "手机游戏", weight: 3 })!;
  const liquid = addClue(s, { text: "控制液体", weight: 2 })!;
  const tilt = addClue(s, { text: "靠倾斜控制", weight: 2 })!;
  const pixel = addClue(s, { text: "像素风", polarity: "exclude", weight: 1 })!;
  const src = addSource(s, {
    kind: "page",
    origin: "html",
    url: "https://example.com/puddle",
    title: "Puddle",
    text: "Puddle is a mobile puzzle game where you tilt the world to guide liquid. Its art style is clean and vector based, with no pixel art.",
  });
  return { s, ids: { mobile: mobile.id, liquid: liquid.id, tilt: tilt.id, pixel: pixel.id }, src: src.id };
}

function cand(s: Session, name: string, src: string) {
  const res = addCandidate(s, { name, sourceIds: [src], url: `https://example.com/${name}` }, 1);
  if (!res.ok) throw new Error(res.error);
  return res.candidate.id;
}

function check(s: Session, id: string, clueId: string, verdict: Verdict, quote: string, src: string) {
  return applyChecks(s, id, [{ clueId, verdict, quote, sourceId: src, note: "" }]);
}

describe("rankCandidates", () => {
  it("ranks by the verified evidence matrix, deterministically", () => {
    const { s, ids, src } = setup();
    const a = cand(s, "Puddle", src);
    const b = cand(s, "Other", src);
    check(s, a, ids.mobile, "consistent", "a mobile puzzle game", src);
    check(s, a, ids.liquid, "consistent", "guide liquid", src);
    check(s, b, ids.mobile, "consistent", "a mobile puzzle game", src);
    check(s, b, ids.liquid, "inconsistent", "guide liquid", src);

    const r1 = rankCandidates(s);
    const r2 = rankCandidates(structuredClone(s));
    expect(r1.map((c) => c.name)).toEqual(["Puddle", "Other"]);
    expect(r1.map((c) => c.confidence)).toEqual(r2.map((c) => c.confidence));
    expect(r1[0].coverage).toBe(0.5);
  });

  it("treats a satisfied exclude clue as support", () => {
    const { s, ids, src } = setup();
    const a = cand(s, "Puddle", src);
    const before = rankCandidates(s)[0].score;
    check(s, a, ids.pixel, "consistent", "with no pixel art", src);
    expect(rankCandidates(s)[0].score).toBeGreaterThan(before);
  });

  it("leaves probability mass for 'not found yet' when nothing is verified", () => {
    const { s, src } = setup();
    cand(s, "Puddle", src);
    expect(rankCandidates(s)[0].confidence).toBeLessThan(0.5);
  });

  it("ignores rejected candidates", () => {
    const { s, src } = setup();
    const a = cand(s, "Puddle", src);
    s.candidates.find((c) => c.id === a)!.status = "rejected";
    expect(rankCandidates(s)).toHaveLength(0);
  });
});

describe("assess", () => {
  it("is solved when one candidate explains most clues with high confidence", () => {
    const { s, ids, src } = setup();
    const a = cand(s, "Puddle", src);
    check(s, a, ids.mobile, "consistent", "a mobile puzzle game", src);
    check(s, a, ids.liquid, "consistent", "guide liquid", src);
    check(s, a, ids.tilt, "consistent", "tilt the world", src);
    expect(assess(s).solved).toBe(true);
  });

  it("is never solved while a certain clue is contradicted", () => {
    const { s, ids, src } = setup();
    const a = cand(s, "Puddle", src);
    check(s, a, ids.mobile, "inconsistent", "a mobile puzzle game", src);
    check(s, a, ids.liquid, "consistent", "guide liquid", src);
    check(s, a, ids.tilt, "consistent", "tilt the world", src);
    const res = assess(s);
    expect(res.solved).toBe(false);
    expect(res.reason).toContain("冲突");
  });

  it("is not solved when two candidates explain the memory equally well", () => {
    const { s, ids, src } = setup();
    for (const name of ["Puddle", "Twin"]) {
      const id = cand(s, name, src);
      check(s, id, ids.mobile, "consistent", "a mobile puzzle game", src);
      check(s, id, ids.liquid, "consistent", "guide liquid", src);
      check(s, id, ids.tilt, "consistent", "tilt the world", src);
    }
    expect(assess(s).solved).toBe(false);
  });
});
