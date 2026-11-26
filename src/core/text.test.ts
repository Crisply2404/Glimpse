import { describe, expect, it } from "vitest";

import { canonicalUrl, cleanupName, namesMatch, quoteAppearsIn } from "./text";

describe("quoteAppearsIn", () => {
  const text = "Puddle is a physics-based puzzle game. Tilt the world to guide the liquid through 49 levels.\n“像素风”不是它的特点。";

  it("accepts verbatim spans regardless of whitespace and case", () => {
    expect(quoteAppearsIn(text, "tilt the world   to guide the LIQUID")).toBe(true);
  });

  it("folds full-width punctuation and curly quotes", () => {
    expect(quoteAppearsIn(text, '"像素风"不是它的特点')).toBe(true);
  });

  it("accepts elided quotes when every piece is present in order", () => {
    expect(quoteAppearsIn(text, "physics-based puzzle game … 49 levels")).toBe(true);
    expect(quoteAppearsIn(text, "49 levels … physics-based puzzle")).toBe(false);
  });

  it("rejects paraphrases and quotes too short to mean anything", () => {
    expect(quoteAppearsIn(text, "you tilt your phone to move water")).toBe(false);
    expect(quoteAppearsIn(text, "tilt")).toBe(false);
  });
});

describe("names", () => {
  it("strips store and wiki suffixes", () => {
    expect(cleanupName("Puddle on Steam")).toBe("Puddle");
    expect(cleanupName("Limbo (video game)")).toBe("Limbo");
    expect(cleanupName("Monument Valley - App Store")).toBe("Monument Valley");
  });

  it("matches the same title written differently but not unrelated short names", () => {
    expect(namesMatch("The Legend of Zelda", "legend of zelda")).toBe(true);
    expect(namesMatch("Papers, Please", "Papers Please")).toBe(true);
    expect(namesMatch("Puddle+", "Puddle Plus")).toBe(true);
    expect(namesMatch("Inside", "Limbo")).toBe(false);
    expect(namesMatch("Puddle THD", "Puddle")).toBe(true);
    expect(namesMatch("Puddle Knights", "Puddle")).toBe(false);
    expect(namesMatch("Go", "Go Fish Deluxe")).toBe(false);
  });
});

describe("canonicalUrl", () => {
  it("drops tracking params, hash, www and trailing slash", () => {
    expect(canonicalUrl("https://www.Example.com/a/?utm_source=x&id=3#top")).toBe("https://example.com/a/?id=3");
    expect(canonicalUrl("https://store.steampowered.com/app/123/")).toBe("https://store.steampowered.com/app/123");
    expect(canonicalUrl("javascript:alert(1)")).toBe("");
  });
});
