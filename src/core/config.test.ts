import { describe, expect, it } from "vitest";

import { resolveSettings, settingsFromEnv } from "./config";

const env = { LLM_API_KEY: "server-llm-key", LLM_MODEL: "server-model", TAVILY_API_KEY: "server-tavily", LLM_PRICE_INPUT: "0.4", LLM_PRICE_OUTPUT: "1.6" };

describe("settingsFromEnv", () => {
  it("reads the new names and falls back to the legacy OPENAI_* names", () => {
    expect(settingsFromEnv(env)).toMatchObject({ llm: { model: "server-model" }, search: { provider: "tavily" }, pricing: { inputPerM: 0.4 } });
    expect(settingsFromEnv({ OPENAI_API_KEY: "k", OPENAI_MODEL: "legacy", BRAVE_API_KEY: "b" })).toMatchObject({ llm: { model: "legacy" }, search: { provider: "brave" } });
    expect(settingsFromEnv({})).toBeNull();
  });
});

describe("resolveSettings", () => {
  it("uses server keys when the visitor brings none", async () => {
    const r = await resolveSettings(new Headers(), env);
    expect(r).toMatchObject({ source: "server", settings: { llm: { apiKey: "server-llm-key" } } });
  });

  it("prefers the visitor's own keys and keeps the server's search as fallback", async () => {
    const r = await resolveSettings(new Headers({ "x-llm-key": "mine", "x-llm-model": "deepseek-chat", "x-llm-base-url": "https://8.8.8.8/v1" }), env);
    expect(r).toMatchObject({ source: "user", settings: { llm: { apiKey: "mine", model: "deepseek-chat" }, search: { apiKey: "server-tavily" } } });
  });

  it("refuses a visitor base URL that points into a private network", async () => {
    const r = await resolveSettings(new Headers({ "x-llm-key": "mine", "x-llm-base-url": "http://127.0.0.1:11434/v1" }), env);
    expect(r).toHaveProperty("error");
  });

  it("turns web search off when the visitor picks catalogs only", async () => {
    const r = await resolveSettings(new Headers({ "x-search-provider": "none" }), env);
    expect("settings" in r && r.settings.search).toBeUndefined();
  });

  it("asks for a key when neither side has one", async () => {
    const r = await resolveSettings(new Headers(), {});
    expect(r).toHaveProperty("error");
  });
});
