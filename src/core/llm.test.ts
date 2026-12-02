import { describe, expect, it } from "vitest";

import { chatUrl, createOpenAICompatible, parseJsonObject, redact } from "./llm";
import { RateLimiter } from "./rate-limit";
import { costUsd } from "./trace";

const ok = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 });

describe("chatUrl", () => {
  it("accepts root, /v1, versioned and full endpoint base URLs", () => {
    expect(chatUrl()).toBe("https://api.openai.com/v1/chat/completions");
    expect(chatUrl("https://api.deepseek.com/")).toBe("https://api.deepseek.com/v1/chat/completions");
    expect(chatUrl("https://dashscope.aliyuncs.com/compatible-mode/v1")).toBe("https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions");
    expect(chatUrl("https://open.bigmodel.cn/api/paas/v4")).toBe("https://open.bigmodel.cn/api/paas/v4/chat/completions");
    expect(chatUrl("https://x.test/v1/chat/completions")).toBe("https://x.test/v1/chat/completions");
  });
});

describe("createOpenAICompatible", () => {
  it("retries 429 and 5xx, then returns usage", async () => {
    const statuses = [429, 503];
    const fetchImpl = (async () => {
      const s = statuses.shift();
      return s ? new Response("busy", { status: s, headers: { "retry-after": "0" } }) : ok("hi");
    }) as unknown as typeof fetch;
    const llm = createOpenAICompatible({ apiKey: "sk-test-123456", model: "m", fetchImpl });
    const res = await llm.chat({ messages: [{ role: "user", content: "x" }] });
    expect(res.content).toBe("hi");
    expect(res.usage).toEqual({ inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 });
  });

  it("does not retry 401 and never leaks the key in the error", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ error: { message: "bad key sk-secret-abcdefgh" } }), { status: 401 });
    }) as unknown as typeof fetch;
    const llm = createOpenAICompatible({ apiKey: "sk-secret-abcdefgh", model: "m", fetchImpl });
    await expect(llm.chat({ messages: [{ role: "user", content: "x" }] })).rejects.toThrow(/401/);
    await expect(llm.chat({ messages: [{ role: "user", content: "x" }] })).rejects.not.toThrow(/abcdefgh/);
    expect(calls).toBe(2);
  });

  it("drops response_format for providers that reject JSON mode", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (_: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      bodies.push(body);
      return body.response_format ? new Response(JSON.stringify({ error: { message: "response_format is not supported" } }), { status: 400 }) : ok('{"a":1}');
    }) as unknown as typeof fetch;
    const llm = createOpenAICompatible({ apiKey: "k", model: "m", fetchImpl });
    const res = await llm.chat({ messages: [{ role: "user", content: "x" }], json: true });
    expect(parseJsonObject(res.content)).toEqual({ a: 1 });
    expect(bodies.map((b) => Boolean(b.response_format))).toEqual([true, false]);
  });
});

describe("helpers", () => {
  it("parses JSON wrapped in fences or prose", () => {
    expect(parseJsonObject('```json\n{"x": 2}\n```')).toEqual({ x: 2 });
    expect(parseJsonObject('Sure! {"x": 3} hope this helps')).toEqual({ x: 3 });
  });

  it("redacts secrets", () => {
    expect(redact("token sk-abcdefghijk failed", ["sk-abcdefghijk"])).toBe("token sk-…[redacted] failed");
  });

  it("prices cached input tokens separately when a cached price is set", () => {
    const usage = { inputTokens: 1_000_000, cachedInputTokens: 800_000, outputTokens: 100_000 };
    expect(costUsd(usage, { inputPerM: 0.3, cachedInputPerM: 0.006, outputPerM: 1.2 })).toBeCloseTo(0.2 * 0.3 + 0.8 * 0.006 + 0.1 * 1.2);
    expect(costUsd(usage, { inputPerM: 0.3, outputPerM: 1.2 })).toBeCloseTo(0.3 + 0.12);
    expect(costUsd(usage)).toBeUndefined();
  });

  it("rate limiter allows N per window then reports retry-after", () => {
    const rl = new RateLimiter(2, 1000);
    expect(rl.take("ip", 0).ok).toBe(true);
    expect(rl.take("ip", 10).ok).toBe(true);
    const third = rl.take("ip", 20);
    expect(third.ok).toBe(false);
    expect(rl.take("ip", 1001).ok).toBe(true);
  });
});
