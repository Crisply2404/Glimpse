"use client";

import type { ToolActivity } from "@/core/types";

import { Icon, Spinner, type IconName } from "./ui";

const TOOL: Record<string, { icon: IconName; label: (a: Record<string, unknown>) => string }> = {
  search_web: { icon: "search", label: (a) => `搜索「${a.query}」${a.site ? `（${a.site}）` : ""}` },
  search_catalog: { icon: "book", label: (a) => `查 ${CATALOG[String(a.catalog)] ?? a.catalog}：${a.query}` },
  read_page: { icon: "page", label: (a) => `读网页 ${shortUrl(String(a.url ?? ""))}` },
  add_candidates: { icon: "plus", label: () => "加入候选" },
  verify_candidates: { icon: "check", label: (a) => `核对 ${Array.isArray(a.candidateIds) ? a.candidateIds.length : ""} 个候选` },
  reject_candidate: { icon: "x", label: () => "排除候选" },
  note: { icon: "note", label: () => "记笔记" },
  ask_user: { icon: "ask", label: () => "向你提问" },
  finish: { icon: "flag", label: () => "结束" },
};

const CATALOG: Record<string, string> = {
  wikipedia: "维基百科",
  steam: "Steam",
  app_store: "App Store",
  open_library: "Open Library",
  github: "GitHub",
  itunes_movie: "iTunes 电影",
};

function shortUrl(url: string) {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.length > 1 ? u.pathname.slice(0, 28) : ""}`;
  } catch {
    return url.slice(0, 40);
  }
}

export function Activity({ activities, thoughts, running }: { activities: ToolActivity[]; thoughts: Array<{ step: number; text: string }>; running: boolean }) {
  if (!activities.length && !running) return null;
  const steps = [...new Set([...activities.map((a) => a.step), ...thoughts.map((t) => t.step)])].sort((a, b) => a - b);

  return (
    <section aria-live="polite">
      <h2 className="text-sm font-semibold">过程</h2>
      <ol className="mt-2 space-y-3 border-l border-line pl-4">
        {steps.map((step) => (
          <li key={step} className="relative animate-rise">
            <span className="absolute -left-[1.4rem] top-1 flex h-3 w-3 items-center justify-center rounded-full border border-line bg-surface text-[8px] text-muted" />
            <div className="text-[11px] font-medium text-muted">第 {step} 步</div>
            {thoughts
              .filter((t) => t.step === step)
              .map((t, i) => (
                <p key={i} className="mt-0.5 text-sm italic text-muted">
                  {t.text}
                </p>
              ))}
            <ul className="mt-1 space-y-1">
              {activities
                .filter((a) => a.step === step)
                .map((a) => {
                  const meta = TOOL[a.name] ?? { icon: "spark" as IconName, label: () => a.name };
                  return (
                    <li key={a.callId} className="flex items-start gap-2 text-sm">
                      <span className={`mt-0.5 shrink-0 ${a.status === "error" ? "text-bad" : "text-muted"}`}>
                        {a.status === "running" ? <Spinner /> : <Icon name={meta.icon} className="h-3.5 w-3.5" />}
                      </span>
                      <span className="min-w-0">
                        <span className="break-words">{meta.label(a.args)}</span>
                        {a.summary ? <span className={`block text-xs ${a.status === "error" ? "text-bad" : "text-muted"}`}>{a.summary}</span> : null}
                      </span>
                      {a.ms !== undefined ? <span className="ml-auto shrink-0 text-[11px] tabular-nums text-muted">{(a.ms / 1000).toFixed(1)}s</span> : null}
                    </li>
                  );
                })}
            </ul>
          </li>
        ))}
        {running ? (
          <li className="relative flex items-center gap-2 text-sm text-muted">
            <span className="absolute -left-[1.4rem] top-1.5 h-3 w-3 animate-pulse rounded-full bg-accent" />
            思考中…
          </li>
        ) : null}
      </ol>
    </section>
  );
}
