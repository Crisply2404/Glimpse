export function clampText(input: string, maxLen: number) {
  const text = (input ?? "").trim();
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(0, maxLen - 1))}…`;
}

/** NFKC folds full-width forms, so "ＡＢＣ，" and "ABC," compare equal. */
export function foldText(input: string) {
  return (input ?? "")
    .normalize("NFKC")
    .replace(/[​-‍﻿]/g, "")
    .replace(/[“”„‟«»「」『』]/g, '"')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[‐‑‒–—―]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const MIN_QUOTE_CHARS = 6;

/**
 * True when `quote` is really in `text`. Models often elide the middle of a
 * long span with "..." — each piece must then appear, in order.
 */
export function quoteAppearsIn(text: string, quote: string) {
  const hay = foldText(text);
  const pieces = foldText(quote)
    .split(/\.{3,}|…/)
    .map((p) => p.trim().replace(/^"+|"+$/g, "").trim())
    .filter(Boolean);
  if (!hay || !pieces.length) return false;
  if (pieces.join("").replace(/\s/g, "").length < MIN_QUOTE_CHARS) return false;

  let from = 0;
  for (const piece of pieces) {
    const at = hay.indexOf(piece, from);
    if (at < 0) return false;
    from = at + piece.length;
  }
  return true;
}

export function cleanupName(raw: string) {
  return (raw ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[™®©]/g, "")
    .replace(/\s*[-–|]\s*(apps on google play|google play|app store|steam|wikipedia|维基百科|imdb|goodreads|github)\b.*$/i, "")
    .replace(/\s+on\s+(steam|the app store|app store|google play)\b.*$/i, "")
    .replace(/\s*\((video game|film|movie|novel|book|software|app|游戏|电影|小说|\d{4}[^)]*)\)\s*$/i, "")
    .trim();
}

/** Key used to tell whether two names are the same thing. */
export function nameKey(name: string) {
  return foldText(cleanupName(name))
    .replace(/^the\s+/, "")
    .replace(/&/g, " and ")
    .replace(/\+/g, " plus ")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Same title written differently ("LIMBO" / "Limbo (video game)"). Used to merge candidates. */
export function sameName(a: string, b: string) {
  const ka = nameKey(a);
  return Boolean(ka) && ka === nameKey(b);
}

/**
 * Looser match used to grade eval answers: same name, or one name containing
 * the other when the shorter covers most of it ("Puddle THD" ~ "Puddle", but
 * not "Puddle Knights").
 */
export function namesMatch(a: string, b: string) {
  const ka = nameKey(a);
  const kb = nameKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  const [short, long] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  const cjk = /[぀-鿿]/.test(short);
  if (short.length < (cjk ? 2 : 5)) return false;
  return long.includes(short) && short.length / long.length >= 0.6;
}

export function stableId(prefix: string, input: string) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}_${(h >>> 0).toString(36)}`;
}

export function randomId(prefix: string) {
  const rand = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}

export function safeUrl(raw: string) {
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u;
  } catch {
    return null;
  }
}

/** Canonical form for de-duplicating URLs: no hash, no tracking params, no trailing slash. */
export function canonicalUrl(raw: string) {
  const u = safeUrl(raw);
  if (!u) return "";
  u.hash = "";
  for (const key of [...u.searchParams.keys()]) {
    if (/^(utm_|ref$|fbclid$|gclid$|spm$)/i.test(key)) u.searchParams.delete(key);
  }
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\.(?=.*wikipedia)/, "");
  return u.toString().replace(/\/$/, "");
}

export function hostOf(raw: string) {
  return safeUrl(raw)?.hostname.toLowerCase().replace(/^www\./, "") ?? "";
}
