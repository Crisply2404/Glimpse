import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { nameVariants, parseCases, rankInText, rankOfAnswer, summarize } from "./eval";

describe("eval scoring", () => {
  it("matches answers through names and aliases", () => {
    const ranked = [{ name: "Where's My Water?" }, { name: "地狱边境", aliases: ["LIMBO"] }];
    expect(rankOfAnswer(ranked, ["Limbo"])).toBe(2);
    expect(rankOfAnswer(ranked, ["Inside"])).toBe(0);
  });

  it("reads names that carry a translation in brackets or alternatives after a slash", () => {
    expect(nameVariants("Limbo（地狱边境）")).toEqual(["Limbo（地狱边境）", "Limbo", "地狱边境"]);
    expect(rankOfAnswer([{ name: "Limbo（地狱边境）" }], ["Limbo"])).toBe(1);
    expect(rankOfAnswer([{ name: "HydroTilt / Hydro Tilt" }, { name: "Puddle / Puddle+" }], ["Puddle"])).toBe(2);
    expect(rankOfAnswer([{ name: "Paprika (红辣椒 / 盗梦侦探)" }], ["盗梦侦探"])).toBe(1);
  });

  it("finds an answer mentioned in plain search results", () => {
    expect(rankInText(["Best puzzle games", "Puddle review: tilt the world"], ["Puddle"])).toBe(2);
  });

  it("summarizes hit rates and MRR", () => {
    const s = summarize([
      { id: "a", kind: "game", rank: 1, top: [], ms: 1000, steps: 4 },
      { id: "b", kind: "game", rank: 3, top: [], ms: 3000, steps: 6 },
      { id: "c", kind: "book", rank: 0, top: [], ms: 2000, steps: 12 },
    ]);
    expect(s).toMatchObject({ n: 3, hit1: 1 / 3, hit3: 2 / 3, hit5: 2 / 3, avgMs: 2000, avgSteps: 22 / 3 });
    expect(s.mrr).toBeCloseTo((1 + 1 / 3) / 3);
    expect(s.byKind.game).toEqual({ n: 2, hit1: 1, hit5: 2 });
  });

  it("ships a well-formed case set", () => {
    const cases = parseCases(readFileSync("eval/cases.jsonl", "utf8"));
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    for (const c of cases) {
      expect(c.answers.length, c.id).toBeGreaterThan(0);
      // The description must not give the answer away.
      expect(c.answers.some((a) => c.description.toLowerCase().includes(a.toLowerCase())), c.id).toBe(false);
    }
  });
});
