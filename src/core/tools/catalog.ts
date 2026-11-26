import { clampText } from "../text";
import type { TargetKind } from "../types";
import { stripTags } from "./html";

// Keyless structured catalogs. A hit here is an entity (it has a canonical
// page), not a blog post about one — which is exactly what a candidate needs.

export const CATALOGS = ["wikipedia", "steam", "app_store", "open_library", "github", "itunes_movie"] as const;
export type CatalogId = (typeof CATALOGS)[number];

export type CatalogEntry = {
  name: string;
  url: string;
  kind: TargetKind;
  year?: string;
  imageUrl?: string;
  /** Plain-text description used as a source the verifier can quote. */
  text: string;
};

export interface CatalogClient {
  search(catalog: CatalogId, query: string, opts?: { lang?: string; signal?: AbortSignal }): Promise<CatalogEntry[]>;
}

type FetchLike = typeof fetch;
const UA = { "user-agent": "GlimpseBot/2.0 (+https://github.com/Crisply2404/Glimpse)", accept: "application/json" };

export function createCatalogClient(fetchImpl: FetchLike = fetch): CatalogClient {
  async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    signal?.addEventListener("abort", () => controller.abort());
    try {
      const github = url.startsWith("https://api.github.com/");
      const token = github ? process.env.GITHUB_TOKEN?.trim() : "";
      const res = await fetchImpl(url, { headers: token ? { ...UA, authorization: `Bearer ${token}` } : UA, signal: controller.signal });
      if (github && (res.status === 403 || res.status === 429)) throw new Error("GitHub 搜索限流了（未登录每分钟 10 次；可配置 GITHUB_TOKEN），请换别的目录或 search_web");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  const q = encodeURIComponent;

  return {
    async search(catalog, query, opts) {
      const signal = opts?.signal;
      switch (catalog) {
        case "wikipedia": {
          const lang = /^(en|zh|ja|ko|fr|de|es|ru)$/.test(opts?.lang ?? "") ? opts!.lang! : /[一-鿿]/.test(query) ? "zh" : "en";
          const json = await getJson<{ query?: { search?: Array<{ title: string; snippet?: string; timestamp?: string }> } }>(
            `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${q(query)}&srlimit=8&format=json&origin=*`,
            signal,
          );
          return (json.query?.search ?? []).map((r) => ({
            name: r.title,
            url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, "_"))}`,
            kind: "unknown" as TargetKind,
            text: `${r.title} (Wikipedia): ${stripTags(r.snippet ?? "")}`,
          }));
        }
        case "steam": {
          const json = await getJson<{ items?: Array<{ id: number; name: string; tiny_image?: string; platforms?: Record<string, boolean> }> }>(
            `https://store.steampowered.com/api/storesearch/?term=${q(query)}&l=english&cc=US`,
            signal,
          );
          return (json.items ?? []).slice(0, 8).map((r) => ({
            name: r.name,
            url: `https://store.steampowered.com/app/${r.id}`,
            kind: "game" as TargetKind,
            imageUrl: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${r.id}/header.jpg`,
            text: `${r.name} — Steam game (platforms: ${Object.entries(r.platforms ?? {}).filter(([, v]) => v).map(([k]) => k).join(", ") || "unknown"}).`,
          }));
        }
        case "app_store": {
          const country = /[一-鿿]/.test(query) ? "cn" : "us";
          const json = await getJson<{
            results?: Array<{ trackName: string; trackViewUrl: string; description?: string; releaseDate?: string; genres?: string[]; artworkUrl512?: string; artworkUrl100?: string }>;
          }>(`https://itunes.apple.com/search?term=${q(query)}&entity=software&limit=8&country=${country}`, signal);
          return (json.results ?? []).map((r) => ({
            name: r.trackName,
            url: r.trackViewUrl.split("?")[0],
            kind: (r.genres ?? []).some((g) => /game/i.test(g)) ? ("game" as TargetKind) : ("software" as TargetKind),
            year: r.releaseDate?.slice(0, 4),
            imageUrl: r.artworkUrl512 ?? r.artworkUrl100,
            text: clampText(`${r.trackName} — App Store (${(r.genres ?? []).join(", ")}; first released ${r.releaseDate?.slice(0, 10) ?? "?"}). ${r.description ?? ""}`, 1500),
          }));
        }
        case "itunes_movie": {
          const json = await getJson<{
            results?: Array<{ trackName: string; trackViewUrl?: string; longDescription?: string; releaseDate?: string; primaryGenreName?: string; artistName?: string; artworkUrl100?: string }>;
          }>(`https://itunes.apple.com/search?term=${q(query)}&media=movie&limit=8`, signal);
          return (json.results ?? [])
            .filter((r) => r.trackViewUrl)
            .map((r) => ({
              name: r.trackName,
              url: r.trackViewUrl!.split("?")[0],
              kind: "movie" as TargetKind,
              year: r.releaseDate?.slice(0, 4),
              imageUrl: r.artworkUrl100?.replace("100x100", "400x400"),
              text: clampText(`${r.trackName} (${r.releaseDate?.slice(0, 4) ?? "?"} film, ${r.primaryGenreName ?? ""}, dir. ${r.artistName ?? "?"}). ${r.longDescription ?? ""}`, 1500),
            }));
        }
        case "open_library": {
          const json = await getJson<{
            docs?: Array<{ title: string; key: string; author_name?: string[]; first_publish_year?: number; subject?: string[]; first_sentence?: string[]; cover_i?: number }>;
          }>(`https://openlibrary.org/search.json?q=${q(query)}&limit=8&fields=title,key,author_name,first_publish_year,subject,first_sentence,cover_i`, signal);
          return (json.docs ?? []).map((r) => ({
            name: r.title,
            url: `https://openlibrary.org${r.key}`,
            kind: "book" as TargetKind,
            year: r.first_publish_year ? String(r.first_publish_year) : undefined,
            imageUrl: r.cover_i ? `https://covers.openlibrary.org/b/id/${r.cover_i}-M.jpg` : undefined,
            text: clampText(
              `${r.title} — book by ${(r.author_name ?? ["unknown"]).join(", ")} (${r.first_publish_year ?? "?"}). Subjects: ${(r.subject ?? []).slice(0, 15).join(", ")}. ${(r.first_sentence ?? [])[0] ?? ""}`,
              1500,
            ),
          }));
        }
        case "github": {
          const json = await getJson<{ items?: Array<{ full_name: string; html_url: string; description?: string; topics?: string[]; stargazers_count?: number; created_at?: string; owner?: { avatar_url?: string } }> }>(
            `https://api.github.com/search/repositories?q=${q(query)}&per_page=8`,
            signal,
          );
          return (json.items ?? []).map((r) => ({
            name: r.full_name,
            url: r.html_url,
            kind: "software" as TargetKind,
            year: r.created_at?.slice(0, 4),
            imageUrl: r.owner?.avatar_url,
            text: `${r.full_name} — GitHub repository (${r.stargazers_count ?? 0} stars). ${r.description ?? ""} Topics: ${(r.topics ?? []).join(", ")}`,
          }));
        }
      }
    },
  };
}
