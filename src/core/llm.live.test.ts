import { describe, expect, it } from "vitest";

import { settingsFromEnv } from "./config";
import { createOpenAICompatible, type ChatMessage, type ToolSpec } from "./llm";

// 真实模型服务上的测试：需要 LLM_API_KEY（npm run test:live 会读取 .env.local），没有 Key 时跳过。
const settings = settingsFromEnv();
const llm = settings ? createOpenAICompatible({ apiKey: settings.llm.apiKey, baseUrl: settings.llm.baseUrl, model: settings.llm.model }) : null;

const lookup: ToolSpec = {
  type: "function",
  function: {
    name: "lookup_year",
    description: "Look up the release year of a video game by its exact title.",
    parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"], additionalProperties: false },
  },
};

describe.skipIf(!llm)("OpenAI-compatible client against the configured provider", () => {
  it("completes a tool-call round trip, carrying reasoning back when the provider returns it", async () => {
    const messages: ChatMessage[] = [
      { role: "system", content: "Answer using the lookup_year tool. Call it exactly once." },
      { role: "user", content: "In which year was the game Limbo released?" },
    ];
    const first = await llm!.chat({ messages, tools: [lookup] });
    expect(first.toolCalls).toHaveLength(1);
    expect(first.toolCalls[0].function.name).toBe("lookup_year");

    messages.push({
      role: "assistant",
      content: first.content,
      tool_calls: first.toolCalls,
      ...(first.reasoningContent !== undefined ? { reasoning_content: first.reasoningContent } : {}),
    });
    messages.push({ role: "tool", tool_call_id: first.toolCalls[0].id, content: JSON.stringify({ year: 2010 }) });

    const second = await llm!.chat({ messages, tools: [lookup] });
    expect(second.content ?? "").toContain("2010");
    expect(second.usage.inputTokens).toBeGreaterThan(0);
  }, 120_000);

  it("returns a JSON object in JSON mode", async () => {
    const res = await llm!.chat({
      json: true,
      messages: [
        { role: "system", content: 'Reply with a json object of the form {"answer": string}.' },
        { role: "user", content: "Name the developer studio of the game Limbo." },
      ],
    });
    expect(JSON.parse(res.content ?? "")).toHaveProperty("answer");
  }, 120_000);
});
