"use client";

import type { Session } from "@/core/types";

// Everything here is per-browser convenience storage. Reads and writes are
// wrapped because storage can be full, disabled or blocked.

const SESSIONS_KEY = "glimpse.sessions.v2";
const SETTINGS_KEY = "glimpse.settings.v1";
const THEME_KEY = "glimpse.theme";
const MAX_SESSIONS = 12;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadSessions(): Session[] {
  const list = read<Session[]>(SESSIONS_KEY, []);
  return Array.isArray(list) ? list.filter((s) => s?.version === 2) : [];
}

/** Save newest first; on quota errors drop the oldest sessions until it fits. */
export function saveSession(session: Session) {
  let list = [session, ...loadSessions().filter((s) => s.id !== session.id)].slice(0, MAX_SESSIONS);
  while (list.length && !write(SESSIONS_KEY, list)) list = list.slice(0, -1);
}

export function deleteSession(id: string) {
  write(SESSIONS_KEY, loadSessions().filter((s) => s.id !== id));
}

export type SearchChoice = "server" | "tavily" | "brave" | "none";

export type ClientSettings = {
  preset: string;
  llmKey: string;
  llmBaseUrl: string;
  llmModel: string;
  search: SearchChoice;
  searchKey: string;
};

export const EMPTY_SETTINGS: ClientSettings = {
  preset: "openai",
  llmKey: "",
  llmBaseUrl: "https://api.openai.com/v1",
  llmModel: "gpt-5-mini",
  search: "server",
  searchKey: "",
};

export function loadSettings(): ClientSettings {
  return { ...EMPTY_SETTINGS, ...read<Partial<ClientSettings>>(SETTINGS_KEY, {}) };
}

export function saveSettings(settings: ClientSettings) {
  return write(SETTINGS_KEY, settings);
}

export function loadTheme(): "light" | "dark" | null {
  const t = read<string | null>(THEME_KEY, null);
  return t === "light" || t === "dark" ? t : null;
}

export function saveTheme(theme: "light" | "dark") {
  write(THEME_KEY, theme);
}

/** Headers for bring-your-own-key requests. Empty when the visitor uses the server's keys. */
export function byokHeaders(s: ClientSettings): Record<string, string> {
  const h: Record<string, string> = {};
  if (s.llmKey.trim()) {
    h["x-llm-key"] = s.llmKey.trim();
    if (s.llmBaseUrl.trim()) h["x-llm-base-url"] = s.llmBaseUrl.trim();
    if (s.llmModel.trim()) h["x-llm-model"] = s.llmModel.trim();
  }
  if ((s.search === "tavily" || s.search === "brave") && s.searchKey.trim()) {
    h["x-search-provider"] = s.search;
    h["x-search-key"] = s.searchKey.trim();
  }
  if (s.search === "none") h["x-search-provider"] = "none";
  return h;
}

export const PRESETS: Array<{ id: string; label: string; baseUrl: string; model: string }> = [
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-5-mini" },
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com", model: "deepseek-flash" },
  { id: "qwen", label: "通义千问（百炼）", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus" },
  { id: "kimi", label: "Kimi（月之暗面）", baseUrl: "https://api.moonshot.cn/v1", model: "kimi-latest" },
  { id: "glm", label: "智谱 GLM", baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4-plus" },
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-5-mini" },
  { id: "custom", label: "其他（OpenAI 兼容）", baseUrl: "", model: "" },
];
