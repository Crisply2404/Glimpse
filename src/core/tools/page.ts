import { lookup } from "node:dns/promises";
import { isIP, setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";

import { clampText, safeUrl } from "../text";
import { extractPage, stripTags } from "./html";

export type PageContent = { url: string; title: string; text: string; imageUrl?: string; reader: string };

export interface PageReader {
  read(url: string, signal?: AbortSignal): Promise<PageContent>;
}

// Node gives each address only 250 ms to connect before trying the next one,
// which fails on slow or proxied links even when the site is up.
setDefaultAutoSelectFamilyAttemptTimeout?.(2500);

type FetchLike = typeof fetch;
type Resolver = (host: string) => Promise<string[]>;

const USER_AGENT = "GlimpseBot/2.0 (+https://github.com/Crisply2404/Glimpse)";
const MAX_BYTES = 1_500_000;
const MAX_TEXT = 6000;
const MAX_REDIRECTS = 4;

// ---------------------------------------------------------------------------
// SSRF guard: the model chooses URLs, and those URLs come from web pages the
// model has read, so a page could steer us at internal services. Every hop
// (including redirects) must resolve only to public addresses.
// ---------------------------------------------------------------------------

export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x === "::" || x === "::1") return true;
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x);
  }
  return true;
}

const defaultResolver: Resolver = async (host) => (await lookup(host, { all: true })).map((a) => a.address);

export async function assertPublicUrl(raw: string, resolve: Resolver = defaultResolver): Promise<URL> {
  const u = safeUrl(raw);
  if (!u) throw new Error("只能读取 http/https 链接");
  if (u.username || u.password) throw new Error("链接里不能带账号密码");
  if (u.port && !["80", "443"].includes(u.port)) throw new Error("只能读取 80/443 端口");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (/^(localhost|.*\.localhost|.*\.local|.*\.internal|metadata\.google\.internal)$/i.test(host)) throw new Error("不能读取内网地址");
  const addresses = isIP(host) ? [host] : await resolve(host);
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error("不能读取内网地址");
  return u;
}

async function readCapped(res: Response) {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    chunks.push(value);
    if (total >= MAX_BYTES) {
      await reader.cancel();
      break;
    }
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c.subarray(0, Math.min(c.byteLength, total - off)), off);
    off += c.byteLength;
    if (off >= total) break;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(buf);
}

async function fetchPublic(url: string, fetchImpl: FetchLike, resolve: Resolver, signal?: AbortSignal, accept = "text/html,text/plain;q=0.9,application/json;q=0.8") {
  let current = (await assertPublicUrl(url, resolve)).toString();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    signal?.addEventListener("abort", () => controller.abort());
    try {
      const res = await fetchImpl(current, {
        redirect: "manual",
        headers: { "user-agent": USER_AGENT, accept, "accept-language": "zh-CN,zh;q=0.9,en;q=0.8" },
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        current = (await assertPublicUrl(new URL(res.headers.get("location")!, current).toString(), resolve)).toString();
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const type = res.headers.get("content-type") ?? "";
      if (type && !/text\/|json|xml/i.test(type)) throw new Error(`不是网页（${type.split(";")[0]}）`);
      return { url: current, body: await readCapped(res) };
    } catch (e) {
      if (controller.signal.aborted && !signal?.aborted) throw new Error("读取超时");
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("重定向次数过多");
}

// ---------------------------------------------------------------------------
// Structured readers: store pages and Wikipedia have clean JSON APIs, which
// give far better text than scraping their HTML.
// ---------------------------------------------------------------------------

type Structured = (u: URL, get: (url: string) => Promise<string>) => Promise<PageContent | null>;

const wikipedia: Structured = async (u, get) => {
  const m = u.hostname.match(/^([a-z-]+)\.(?:m\.)?wikipedia\.org$/i);
  if (!m || !u.pathname.startsWith("/wiki/")) return null;
  const title = decodeURIComponent(u.pathname.slice(6));
  const api = `https://${m[1]}.wikipedia.org/w/api.php?action=query&prop=extracts|pageimages&explaintext=1&exchars=${MAX_TEXT}&pithumbsize=400&redirects=1&format=json&titles=${encodeURIComponent(title)}`;
  const json = JSON.parse(await get(api)) as { query?: { pages?: Record<string, { title?: string; extract?: string; thumbnail?: { source?: string } }> } };
  const page = Object.values(json.query?.pages ?? {})[0];
  if (!page?.extract) return null;
  return { url: u.toString(), title: page.title ?? title, text: page.extract, imageUrl: page.thumbnail?.source, reader: "wikipedia" };
};

const steam: Structured = async (u, get) => {
  if (!/(^|\.)store\.steampowered\.com$/i.test(u.hostname)) return null;
  const id = u.pathname.match(/\/app\/(\d+)/)?.[1];
  if (!id) return null;
  const json = JSON.parse(await get(`https://store.steampowered.com/api/appdetails?appids=${id}&l=english`)) as Record<
    string,
    { success?: boolean; data?: Record<string, unknown> }
  >;
  const d = json[id]?.data as
    | {
        name?: string;
        short_description?: string;
        about_the_game?: string;
        release_date?: { date?: string };
        genres?: Array<{ description?: string }>;
        categories?: Array<{ description?: string }>;
        developers?: string[];
        platforms?: Record<string, boolean>;
        header_image?: string;
      }
    | undefined;
  if (!d?.name) return null;
  const platforms = Object.entries(d.platforms ?? {}).filter(([, v]) => v).map(([k]) => k);
  const text = [
    `${d.name} — Steam game.`,
    d.release_date?.date ? `Release date: ${d.release_date.date}.` : "",
    d.developers?.length ? `Developer: ${d.developers.join(", ")}.` : "",
    d.genres?.length ? `Genres: ${d.genres.map((g) => g.description).join(", ")}.` : "",
    d.categories?.length ? `Features: ${d.categories.map((g) => g.description).join(", ")}.` : "",
    platforms.length ? `Platforms: ${platforms.join(", ")}.` : "",
    d.short_description ? stripTags(d.short_description) : "",
    d.about_the_game ? stripTags(d.about_the_game) : "",
  ]
    .filter(Boolean)
    .join("\n");
  return { url: `https://store.steampowered.com/app/${id}`, title: d.name, text, imageUrl: d.header_image, reader: "steam" };
};

const appStore: Structured = async (u, get) => {
  if (!/(^|\.)apps\.apple\.com$/i.test(u.hostname)) return null;
  const id = u.pathname.match(/\/id(\d+)/)?.[1];
  if (!id) return null;
  const country = u.pathname.match(/^\/([a-z]{2})\//)?.[1] ?? "us";
  const json = JSON.parse(await get(`https://itunes.apple.com/lookup?id=${id}&country=${country}`)) as {
    results?: Array<{ trackName?: string; description?: string; releaseDate?: string; genres?: string[]; artistName?: string; artworkUrl512?: string; supportedDevices?: string[] }>;
  };
  const r = json.results?.[0];
  if (!r?.trackName) return null;
  const text = [
    `${r.trackName} — App Store app by ${r.artistName ?? "unknown"}.`,
    r.releaseDate ? `First released: ${r.releaseDate.slice(0, 10)}.` : "",
    r.genres?.length ? `Genres: ${r.genres.join(", ")}.` : "",
    r.description ?? "",
  ]
    .filter(Boolean)
    .join("\n");
  return { url: u.toString(), title: r.trackName, text, imageUrl: r.artworkUrl512, reader: "app_store" };
};

const STRUCTURED: Structured[] = [wikipedia, steam, appStore];

export function createPageReader(deps: { fetchImpl?: FetchLike; resolve?: Resolver } = {}): PageReader {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const resolve = deps.resolve ?? defaultResolver;

  return {
    async read(raw, signal) {
      const u = await assertPublicUrl(raw, resolve);
      const get = async (url: string) => (await fetchPublic(url, fetchImpl, resolve, signal, "application/json")).body;

      for (const reader of STRUCTURED) {
        try {
          const out = await reader(u, get);
          if (out) return { ...out, text: clampText(out.text, MAX_TEXT) };
        } catch {
          // Fall through to plain HTML.
        }
      }

      const { url, body } = await fetchPublic(u.toString(), fetchImpl, resolve, signal);
      if (/^\s*[{[]/.test(body)) return { url, title: url, text: clampText(body, MAX_TEXT), reader: "json" };
      const page = extractPage(body, url);
      const text = [page.description, page.text].filter(Boolean).join("\n");
      if (text.length < 80) throw new Error("页面几乎没有可读文字（可能需要登录或是纯脚本渲染）");
      return { url, title: page.title || url, text: clampText(text, MAX_TEXT), imageUrl: page.imageUrl, reader: "html" };
    },
  };
}
