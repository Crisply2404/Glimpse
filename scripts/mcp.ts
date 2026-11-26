// Glimpse as an MCP server (stdio), so Claude Desktop, Cursor, Cline and
// other MCP clients can call the same agent as a tool.
//
//   npm run mcp            (reads LLM_* / TAVILY_API_KEY from .env.local or the environment)
//
// The client cannot answer follow-up questions mid-call, so ask_user is off.

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

import { runAgent } from "../src/core/agent";
import { buildDeps, settingsFromEnv } from "../src/core/config";
import { rankCandidates } from "../src/core/scoring";
import { addClue, createSession } from "../src/core/session";
import type { Session } from "../src/core/types";

const RECALL_TOOL = {
  name: "recall",
  description:
    "Identify a game, film, TV show, book, app, website or product the user can only half remember (tip of the tongue). " +
    "Give everything the user remembers as `description`; add certain facts or 'definitely not X' as `clues`. " +
    "Returns ranked candidates with a confidence and, for each remembered detail, a verbatim quote and source URL that supports or contradicts it. " +
    "Takes 30-120 seconds.",
  inputSchema: {
    type: "object",
    properties: {
      description: { type: "string", description: "What the user remembers, in their own words (any language)." },
      clues: {
        type: "array",
        description: "Optional extra facts. polarity 'exclude' means the user is sure it is NOT this.",
        items: {
          type: "object",
          properties: { text: { type: "string" }, polarity: { type: "string", enum: ["include", "exclude"] } },
          required: ["text"],
        },
      },
      max_steps: { type: "number", description: "Agent step budget, 1-20 (default 10)." },
    },
    required: ["description"],
  },
} as const;

function render(session: Session) {
  const ranked = rankCandidates(session).slice(0, 5);
  if (!ranked.length) return "No grounded candidate found. Ask the user for a more specific detail (platform, year, a scene) and call again.";
  const lines = [`Status: ${session.status}. Top candidates (confidence is computed from verified clue checks):`];
  for (const c of ranked) {
    lines.push(`\n${c.rank}. ${c.name}${c.year ? ` (${c.year})` : ""} — ${(c.confidence * 100).toFixed(0)}%${c.url ? ` — ${c.url}` : ""}`);
    if (c.summary) lines.push(`   ${c.summary}`);
    for (const clue of session.clues) {
      const check = c.checks[clue.id];
      if (!check || check.verdict === "unknown") continue;
      const src = check.sourceId ? session.sources[check.sourceId] : undefined;
      lines.push(`   ${check.verdict === "consistent" ? "✓" : "✗"} ${clue.polarity === "exclude" ? "not " : ""}${clue.text}: "${check.quote}"${src ? ` (${src.url})` : ""}`);
    }
  }
  return lines.join("\n");
}

async function main() {
  const settings = settingsFromEnv();
  if (!settings) {
    console.error("Glimpse MCP: set LLM_API_KEY (and optionally LLM_BASE_URL, LLM_MODEL, TAVILY_API_KEY).");
    process.exit(1);
  }
  const deps = buildDeps(settings);

  const server = new Server({ name: "glimpse", version: "2.0.0" }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [RECALL_TOOL] }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    if (req.params.name !== RECALL_TOOL.name) return { isError: true, content: [{ type: "text", text: `Unknown tool ${req.params.name}` }] };
    const args = (req.params.arguments ?? {}) as { description?: string; clues?: Array<{ text?: string; polarity?: string }>; max_steps?: number };
    const description = String(args.description ?? "").trim().slice(0, 900);
    if (!description) return { isError: true, content: [{ type: "text", text: "description is required" }] };

    const session = createSession(description);
    for (const c of args.clues ?? []) {
      if (c?.text) addClue(session, { text: String(c.text), polarity: c.polarity === "exclude" ? "exclude" : "include", origin: "user", weight: 3 });
    }
    const maxSteps = Math.max(1, Math.min(20, Number(args.max_steps) || 10));
    const { run } = await runAgent(session, deps, {
      allowAskUser: false,
      budget: { maxSteps },
      onEvent: (e) => {
        if (e.type === "tool" && e.activity.status !== "running") console.error(`[glimpse] ${e.activity.name}: ${e.activity.summary ?? ""}`);
      },
    });
    if (session.status === "error") return { isError: true, content: [{ type: "text", text: `Glimpse failed: ${run.stopReason}` }] };
    return { content: [{ type: "text", text: render(session) }] };
  });

  await server.connect(new StdioServerTransport());
  console.error(`Glimpse MCP server ready (model ${settings.llm.model}, web search ${settings.search?.provider ?? "off"}).`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
