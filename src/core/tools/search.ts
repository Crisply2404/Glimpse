import { clampText } from "../text";

export type WebHit = { title: string; url: string; snippet: string };

export type SearchProviderId = "tavily" | "brave";

export interface SearchProvider {
  readonly id: SearchProviderId;
  search(query: string, opts?: { maxResults?: number; site?: string; signal?: AbortSignal }): Promise<WebHit[]>;
}

type FetchLike = typeof fetch;

function withTimeout(signal: AbortSignal | undefined, ms: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  signal?.addEventListener("abort", () => controller.abort());
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

async function failure(res: Response, name: string, apiKey: string) {
  const text = (await res.text().catch(() => "")).split(apiKey).join("[redacted]");
  return new Error(`${name} 搜索失败：HTTP ${res.status}${text ? `（${clampText(text, 160)}）` : ""}`);
}

export function tavily(apiKey: string, fetchImpl: FetchLike = fetch): SearchProvider {
  return {
    id: "tavily",
    async search(query, opts) {
      const t = withTimeout(opts?.signal, 20_000);
      try {
        const res = await fetchImpl("https://api.tavily.com/search", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
          signal: t.signal,
          body: JSON.stringify({
            api_key: apiKey,
            query,
            search_depth: "basic",
            max_results: opts?.maxResults ?? 8,
            include_answer: false,
            include_images: false,
            ...(opts?.site ? { include_domains: [opts.site] } : {}),
          }),
        });
        if (!res.ok) throw await failure(res, "Tavily", apiKey);
        const json = (await res.json()) as { results?: Array<{ title?: string; url?: string; content?: string }> };
        return (json.results ?? [])
          .map((r) => ({ title: (r.title ?? "").trim(), url: (r.url ?? "").trim(), snippet: (r.content ?? "").trim() }))
          .filter((r) => r.url && (r.title || r.snippet));
      } finally {
        t.done();
      }
    },
  };
}

export function brave(apiKey: string, fetchImpl: FetchLike = fetch): SearchProvider {
  return {
    id: "brave",
    async search(query, opts) {
      const t = withTimeout(opts?.signal, 20_000);
      try {
        const url = new URL("https://api.search.brave.com/res/v1/web/search");
        url.searchParams.set("q", opts?.site ? `${query} site:${opts.site}` : query);
        url.searchParams.set("count", String(Math.max(1, Math.min(20, opts?.maxResults ?? 8))));
        url.searchParams.set("extra_snippets", "true");
        const res = await fetchImpl(url, {
          headers: { accept: "application/json", "x-subscription-token": apiKey },
          signal: t.signal,
        });
        if (!res.ok) throw await failure(res, "Brave", apiKey);
        const json = (await res.json()) as {
          web?: { results?: Array<{ title?: string; url?: string; description?: string; extra_snippets?: string[] }> };
        };
        const strip = (s: string) => s.replace(/<[^>]+>/g, "");
        return (json.web?.results ?? [])
          .map((r) => ({
            title: strip(r.title ?? "").trim(),
            url: (r.url ?? "").trim(),
            snippet: strip([r.description ?? "", ...(r.extra_snippets ?? [])].join(" … ")).trim(),
          }))
          .filter((r) => r.url && (r.title || r.snippet));
      } finally {
        t.done();
      }
    },
  };
}

export function createSearchProvider(id: SearchProviderId, apiKey: string, fetchImpl?: FetchLike): SearchProvider {
  return id === "brave" ? brave(apiKey, fetchImpl) : tavily(apiKey, fetchImpl);
}
