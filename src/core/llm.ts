// Minimal client for any OpenAI-compatible Chat Completions endpoint
// (OpenAI, DeepSeek, Qwen/DashScope, Kimi, GLM, OpenRouter, vLLM, Ollama…).

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  // reasoning_content：带思考的模型（DeepSeek、Kimi、通义等）返回的思考内容。
  // 请求里有 tools 时，这些服务商要求把它原样带回后续请求，否则返回 400。
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[]; reasoning_content?: string }
  | { role: "tool"; tool_call_id: string; content: string };

export type ToolSpec = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type ChatRequest = {
  messages: ChatMessage[];
  tools?: ToolSpec[];
  /** Ask for a JSON object reply (response_format json_object), with a fallback if unsupported. */
  json?: boolean;
  signal?: AbortSignal;
};

export type ChatResult = {
  content: string | null;
  reasoningContent?: string;
  toolCalls: ToolCall[];
  /** cachedInputTokens 是 inputTokens 里命中服务商上下文缓存的部分（价格低很多）。 */
  usage: TokenUsage;
};

export type TokenUsage = { inputTokens: number; cachedInputTokens: number; outputTokens: number };

export interface LLM {
  readonly model: string;
  chat(req: ChatRequest): Promise<ChatResult>;
}

export type OpenAICompatibleConfig = {
  apiKey: string;
  baseUrl?: string;
  model: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
};

export class LLMError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "LLMError";
  }
}

export function chatUrl(baseUrl?: string) {
  const base = (baseUrl || "https://api.openai.com").replace(/\/+$/, "");
  if (base.endsWith("/chat/completions")) return base;
  return /\/v\d+[a-z]*$/i.test(base) ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
}

export function redact(text: string, secrets: string[]) {
  let out = text;
  for (const s of secrets) if (s && s.length >= 8) out = out.split(s).join(`${s.slice(0, 3)}…[redacted]`);
  return out;
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new Error("aborted"));
    });
  });
}

type RawResponse = {
  choices?: Array<{ message?: { content?: string | null; reasoning_content?: string | null; tool_calls?: ToolCall[] } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
  error?: { message?: string };
};

export function createOpenAICompatible(config: OpenAICompatibleConfig): LLM {
  const url = chatUrl(config.baseUrl);
  const doFetch = config.fetchImpl ?? fetch;
  const maxRetries = config.maxRetries ?? 3;
  const timeoutMs = config.timeoutMs ?? 90_000;
  let jsonModeSupported = true;

  async function once(req: ChatRequest, useJsonMode: boolean): Promise<ChatResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    req.signal?.addEventListener("abort", onAbort);
    try {
      const body: Record<string, unknown> = { model: config.model, messages: req.messages };
      if (req.tools?.length) {
        body.tools = req.tools;
        body.tool_choice = "auto";
      }
      if (useJsonMode) body.response_format = { type: "json_object" };

      const res = await doFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await res.text();
      let json: RawResponse = {};
      try {
        json = JSON.parse(text) as RawResponse;
      } catch {
        /* non-JSON error page */
      }
      if (!res.ok) {
        const detail = json.error?.message ?? text.slice(0, 300);
        const err = new LLMError(`模型服务返回 HTTP ${res.status}：${redact(detail, [config.apiKey])}`, res.status);
        const retryAfter = res.headers.get("retry-after");
        if (retryAfter !== null && Number.isFinite(Number(retryAfter))) (err as LLMError & { retryAfter?: number }).retryAfter = Number(retryAfter);
        throw err;
      }
      const message = json.choices?.[0]?.message;
      if (!message) throw new LLMError("模型服务返回为空（没有 choices）");
      return {
        content: message.content ?? null,
        reasoningContent: message.reasoning_content ?? undefined,
        toolCalls: (message.tool_calls ?? []).filter((t) => t?.function?.name),
        usage: {
          inputTokens: json.usage?.prompt_tokens ?? 0,
          // 不报告缓存的服务商按没有命中缓存计
          cachedInputTokens: json.usage?.prompt_tokens_details?.cached_tokens ?? 0,
          outputTokens: json.usage?.completion_tokens ?? 0,
        },
      };
    } catch (e) {
      if (req.signal?.aborted) throw new LLMError("已取消");
      if (controller.signal.aborted) throw new LLMError(`模型服务超时（>${Math.round(timeoutMs / 1000)}s）`);
      // undici reports DNS/TLS/connection problems as a bare "fetch failed".
      if (e instanceof TypeError) throw new LLMError(`连不上模型服务 ${new URL(url).host}（network: ${e.message}）`);
      throw e;
    } finally {
      clearTimeout(timer);
      req.signal?.removeEventListener("abort", onAbort);
    }
  }

  return {
    model: config.model,
    async chat(req) {
      let attempt = 0;
      for (;;) {
        const useJsonMode = Boolean(req.json && jsonModeSupported);
        try {
          return await once(req, useJsonMode);
        } catch (e) {
          const err = e as Error & { status?: number; retryAfter?: number };
          if (useJsonMode && err.status === 400 && /response_format|json_object|json mode/i.test(err.message)) {
            jsonModeSupported = false;
            continue;
          }
          const retryable = err.status === 429 || (err.status ?? 0) >= 500 || /超时|fetch failed|ECONNRESET|network/i.test(err.message);
          if (!retryable || attempt >= maxRetries || req.signal?.aborted) {
            throw err instanceof LLMError ? err : new LLMError(redact(String(err?.message ?? err), [config.apiKey]), err?.status);
          }
          const backoff = err.retryAfter !== undefined ? Math.min(30, err.retryAfter) * 1000 : Math.min(8000, 600 * 2 ** attempt) + Math.random() * 300;
          attempt += 1;
          await sleep(backoff, req.signal);
        }
      }
    },
  };
}

/** Pull a JSON object out of a model reply, tolerating code fences and leading prose. */
export function parseJsonObject<T = Record<string, unknown>>(content: string | null): T {
  const text = (content ?? "").trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const candidate = fenced ?? text;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(candidate.slice(start, end + 1)) as T;
    throw new LLMError(`模型没有返回合法 JSON：${text.slice(0, 160)}`);
  }
}
