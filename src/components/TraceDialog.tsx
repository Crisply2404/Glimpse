"use client";

import type { RunRecord, Span } from "@/core/types";

import { Button, Dialog, Icon } from "./ui";

const KIND_COLOR: Record<Span["kind"], string> = {
  run: "bg-ink/30",
  step: "bg-muted/40",
  llm: "bg-accent",
  verifier: "bg-ok",
  tool: "bg-amber-500",
};

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Per-run trace: every model call, verifier call and tool call, with timing and tokens. */
export function TraceDialog({ open, onClose, spans, run }: { open: boolean; onClose: () => void; spans: Span[]; run?: RunRecord }) {
  const total = Math.max(1, ...spans.map((s) => s.endMs ?? s.startMs));
  const depth = (s: Span): number => (s.parentId ? 1 + depth(spans.find((p) => p.id === s.parentId) ?? ({} as Span)) : 0);
  const llm = spans.filter((s) => s.kind === "llm" || s.kind === "verifier");
  const tokens = llm.reduce((n, s) => n + (s.inputTokens ?? 0) + (s.outputTokens ?? 0), 0);

  return (
    <Dialog open={open} onClose={onClose} title="运行追踪（Trace）" wide>
      {!spans.length ? (
        <p className="text-sm text-muted">还没有运行记录。</p>
      ) : (
        <div className="space-y-4 text-sm">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[
              ["耗时", `${(total / 1000).toFixed(1)}s`],
              ["模型调用", String(llm.length)],
              ["Token", tokens.toLocaleString()],
              ["工具调用", String(spans.filter((s) => s.kind === "tool").length)],
              ["费用", run?.costUsd !== undefined ? `$${run.costUsd.toFixed(4)}` : "未配置单价"],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg bg-sunk p-2">
                <div className="text-xs text-muted">{k}</div>
                <div className="font-semibold tabular-nums">{v}</div>
              </div>
            ))}
          </div>

          <div className="space-y-0.5 font-mono text-xs">
            {spans.map((s) => {
              const end = s.endMs ?? total;
              return (
                <div key={s.id} className="grid grid-cols-[minmax(0,14rem)_1fr_6rem] items-center gap-2">
                  <div className={`truncate ${s.error ? "text-bad" : ""}`} style={{ paddingLeft: `${depth(s) * 0.75}rem` }} title={s.error ?? s.name}>
                    {s.name}
                  </div>
                  <div className="relative h-3 rounded bg-sunk">
                    <div
                      className={`absolute top-0 h-3 rounded ${KIND_COLOR[s.kind]} ${s.error ? "ring-1 ring-bad" : ""}`}
                      style={{ left: `${(s.startMs / total) * 100}%`, width: `${Math.max(0.4, ((end - s.startMs) / total) * 100)}%` }}
                    />
                  </div>
                  <div className="text-right tabular-nums text-muted">
                    {((end - s.startMs) / 1000).toFixed(2)}s{s.inputTokens ? ` ${Math.round(((s.inputTokens ?? 0) + (s.outputTokens ?? 0)) / 100) / 10}k` : ""}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex justify-end">
            <Button onClick={() => download(`glimpse-trace-${run?.id ?? "run"}.json`, { run, spans })}>
              <Icon name="copy" /> 导出 JSON
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
