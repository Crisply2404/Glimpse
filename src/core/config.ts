import type { AgentDeps } from "./agent";
import { createOpenAICompatible } from "./llm";
import type { Pricing } from "./trace";
import { createCatalogClient } from "./tools/catalog";
import { assertPublicUrl, createPageReader } from "./tools/page";
import { createSearchProvider, type SearchProviderId } from "./tools/search";

export type Settings = {
  llm: { apiKey: string; baseUrl?: string; model: string; verifierModel?: string };
  search?: { provider: SearchProviderId; apiKey: string };
  pricing?: Pricing;
};

export const DEFAULT_MODEL = "gpt-5-mini";

type Env = Record<string, string | undefined>;

const pick = (env: Env, ...names: string[]) => names.map((n) => env[n]?.trim()).find(Boolean) ?? "";

export function settingsFromEnv(env: Env = process.env): Settings | null {
  const apiKey = pick(env, "LLM_API_KEY", "OPENAI_API_KEY");
  if (!apiKey) return null;
  const providerRaw = pick(env, "SEARCH_PROVIDER").toLowerCase();
  const tavilyKey = pick(env, "TAVILY_API_KEY");
  const braveKey = pick(env, "BRAVE_API_KEY");
  const provider: SearchProviderId | "" = providerRaw === "brave" ? "brave" : providerRaw === "tavily" ? "tavily" : tavilyKey ? "tavily" : braveKey ? "brave" : "";
  const searchKey = provider === "brave" ? braveKey : provider === "tavily" ? tavilyKey : "";
  const priceIn = Number(pick(env, "LLM_PRICE_INPUT"));
  const priceOut = Number(pick(env, "LLM_PRICE_OUTPUT"));
  const priceCached = Number(pick(env, "LLM_PRICE_CACHED_INPUT"));

  return {
    llm: {
      apiKey,
      baseUrl: pick(env, "LLM_BASE_URL", "OPENAI_BASE_URL") || undefined,
      model: pick(env, "LLM_MODEL", "OPENAI_MODEL") || DEFAULT_MODEL,
      verifierModel: pick(env, "LLM_VERIFIER_MODEL") || undefined,
    },
    search: provider && searchKey ? { provider, apiKey: searchKey } : undefined,
    pricing:
      priceIn > 0 && priceOut > 0 ? { inputPerM: priceIn, outputPerM: priceOut, ...(priceCached > 0 ? { cachedInputPerM: priceCached } : {}) } : undefined,
  };
}

export const BYOK_HEADERS = {
  llmKey: "x-llm-key",
  llmBaseUrl: "x-llm-base-url",
  llmModel: "x-llm-model",
  searchProvider: "x-search-provider",
  searchKey: "x-search-key",
} as const;

export type ResolvedSettings = { settings: Settings; source: "user" | "server" };

/**
 * Visitor-supplied keys (BYOK) win over the server's own. A visitor's base URL
 * is checked like any other outbound URL so it cannot point at our network.
 */
export async function resolveSettings(headers: Headers, env: Env = process.env): Promise<ResolvedSettings | { error: string }> {
  const server = settingsFromEnv(env);
  const userKey = headers.get(BYOK_HEADERS.llmKey)?.trim();
  const userSearchKey = headers.get(BYOK_HEADERS.searchKey)?.trim();
  const providerHeader = headers.get(BYOK_HEADERS.searchProvider)?.trim();
  const userSearch = userSearchKey ? { provider: providerHeader === "brave" ? ("brave" as const) : ("tavily" as const), apiKey: userSearchKey } : undefined;
  // "none" means the visitor chose catalogs only, even if the server has a search key.
  const search = (fallback?: Settings["search"]) => (providerHeader === "none" ? undefined : (userSearch ?? fallback));

  if (userKey) {
    const baseUrl = headers.get(BYOK_HEADERS.llmBaseUrl)?.trim() || undefined;
    if (baseUrl) {
      try {
        await assertPublicUrl(baseUrl);
      } catch (e) {
        return { error: `模型服务地址不可用：${e instanceof Error ? e.message : e}` };
      }
    }
    return {
      source: "user",
      settings: {
        llm: { apiKey: userKey, baseUrl, model: headers.get(BYOK_HEADERS.llmModel)?.trim() || DEFAULT_MODEL },
        search: search(server?.search),
      },
    };
  }
  if (!server) return { error: "服务器没有配置模型 Key：请在右上角「设置」里填写你自己的 Key（只保存在你的浏览器里）。" };
  return { source: "server", settings: { ...server, search: search(server.search) } };
}

export function buildDeps(settings: Settings): AgentDeps {
  const llm = createOpenAICompatible({ apiKey: settings.llm.apiKey, baseUrl: settings.llm.baseUrl, model: settings.llm.model });
  const verifierLlm = settings.llm.verifierModel
    ? createOpenAICompatible({ apiKey: settings.llm.apiKey, baseUrl: settings.llm.baseUrl, model: settings.llm.verifierModel })
    : undefined;
  return {
    llm,
    verifierLlm,
    search: settings.search ? createSearchProvider(settings.search.provider, settings.search.apiKey) : undefined,
    catalogs: createCatalogClient(),
    pages: createPageReader(),
    pricing: settings.pricing,
  };
}

export function secretsOf(settings: Settings) {
  return [settings.llm.apiKey, settings.search?.apiKey ?? ""].filter(Boolean);
}
