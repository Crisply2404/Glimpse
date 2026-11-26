import { runAgent } from "@/core/agent";
import { buildDeps, resolveSettings, secretsOf } from "@/core/config";
import { redact } from "@/core/llm";
import { RateLimiter } from "@/core/rate-limit";
import { parseRunRequest } from "@/core/schema";
import type { AgentEvent } from "@/core/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_BODY_BYTES = 2_000_000;
const limiter = new RateLimiter(Number(process.env.RATE_LIMIT_PER_HOUR ?? 20), 60 * 60 * 1000);

function jsonError(status: number, error: string, headers?: Record<string, string>) {
  return new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json", ...headers } });
}

function clientIp(req: Request) {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
}

/**
 * Runs the agent on the session the browser sends and streams AgentEvents as
 * NDJSON. The server keeps no session state: the final `done` event carries
 * the full session, which the browser stores and sends back next time.
 */
export async function POST(req: Request) {
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return jsonError(413, "会话太大了，请新建一个会话");

  let input;
  try {
    input = parseRunRequest(await req.json());
  } catch (e) {
    return jsonError(400, `请求格式不对：${e instanceof Error ? e.message.slice(0, 300) : e}`);
  }

  const resolved = await resolveSettings(req.headers);
  if ("error" in resolved) return jsonError(400, resolved.error);

  if (resolved.source === "server") {
    const gate = limiter.take(clientIp(req));
    if (!gate.ok) {
      return jsonError(429, `公共额度用得太快了，请 ${Math.ceil(gate.retryAfterSec / 60)} 分钟后再试，或在「设置」里填自己的 Key。`, {
        "retry-after": String(gate.retryAfterSec),
      });
    }
  }

  const deps = buildDeps(resolved.settings);
  const secrets = secretsOf(resolved.settings);
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (event: AgentEvent) => {
        if (!open) return;
        const safe = event.type === "error" ? { ...event, message: redact(event.message, secrets) } : event;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(safe)}\n`));
        } catch {
          open = false;
        }
      };
      try {
        await runAgent(input.session, deps, {
          instruction: input.instruction,
          budget: input.maxSteps ? { maxSteps: input.maxSteps } : undefined,
          signal: req.signal,
          onEvent: send,
        });
      } catch (e) {
        send({ type: "error", message: e instanceof Error ? e.message : String(e) });
      } finally {
        open = false;
        try {
          controller.close();
        } catch {
          /* client went away */
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
