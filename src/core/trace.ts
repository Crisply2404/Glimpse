import type { Span } from "./types";

/** Span recorder for one run. Times are ms since the run started so traces are portable. */
export class Tracer {
  readonly spans: Span[] = [];
  private readonly t0 = Date.now();
  private seq = 0;

  constructor(private readonly onSpan?: (span: Span) => void) {}

  now() {
    return Date.now() - this.t0;
  }

  start(kind: Span["kind"], name: string, parentId?: string, attrs?: Span["attrs"]): Span {
    const span: Span = { id: `sp${++this.seq}`, parentId, kind, name, startMs: this.now(), attrs };
    this.spans.push(span);
    return span;
  }

  end(span: Span, patch?: Partial<Pick<Span, "inputTokens" | "outputTokens" | "error" | "attrs">>) {
    span.endMs = this.now();
    if (patch?.inputTokens !== undefined) span.inputTokens = patch.inputTokens;
    if (patch?.outputTokens !== undefined) span.outputTokens = patch.outputTokens;
    if (patch?.error) span.error = patch.error;
    if (patch?.attrs) span.attrs = { ...span.attrs, ...patch.attrs };
    this.onSpan?.(span);
    return span;
  }

  async wrap<T>(kind: Span["kind"], name: string, parentId: string | undefined, fn: (span: Span) => Promise<T>): Promise<T> {
    const span = this.start(kind, name, parentId);
    try {
      const out = await fn(span);
      if (span.endMs === undefined) this.end(span);
      return out;
    } catch (e) {
      this.end(span, { error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  }
}

/** 每百万 token 的美元单价。cachedInputPerM 是命中缓存的输入单价，没设时按普通输入价算。 */
export type Pricing = { inputPerM: number; cachedInputPerM?: number; outputPerM: number };

export function costUsd(usage: { inputTokens: number; cachedInputTokens: number; outputTokens: number }, pricing?: Pricing) {
  if (!pricing) return undefined;
  const fresh = usage.inputTokens - usage.cachedInputTokens;
  const cachedPrice = pricing.cachedInputPerM ?? pricing.inputPerM;
  return (fresh * pricing.inputPerM + usage.cachedInputTokens * cachedPrice + usage.outputTokens * pricing.outputPerM) / 1_000_000;
}
