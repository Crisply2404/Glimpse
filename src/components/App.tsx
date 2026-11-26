"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { rankCandidates } from "@/core/scoring";
import { addClue, createSession, rejectCandidate, removeClue, restoreCandidate } from "@/core/session";
import type { Clue, Polarity, Session } from "@/core/types";

import { Activity } from "./Activity";
import { CandidateCard } from "./CandidateCard";
import { CluePanel } from "./CluePanel";
import { Composer } from "./Composer";
import { HistoryDialog } from "./HistoryDialog";
import { QuestionCard } from "./QuestionCard";
import { SettingsDialog, type ServerInfo } from "./SettingsDialog";
import { deleteSession, EMPTY_SETTINGS, loadSessions, loadSettings, loadTheme, saveSession, saveSettings, saveTheme, type ClientSettings } from "./storage";
import { TraceDialog } from "./TraceDialog";
import { Button, Icon, Spinner } from "./ui";
import { useRun } from "./useRun";

const REPO = "https://github.com/Crisply2404/Glimpse";

/** A stopped run only streamed trimmed snapshots; keep full texts for sources we already had. */
function reconcile(live: Session, full: Session | null): Session {
  const sources = { ...live.sources };
  for (const [id, s] of Object.entries(full?.sources ?? {})) if (sources[id]) sources[id] = s;
  return { ...live, sources, status: live.pendingQuestion ? "needs_input" : "idle" };
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [live, setLive] = useState<Session | null>(null);
  const [changes, setChanges] = useState<string[]>([]);
  const [settings, setSettings] = useState<ClientSettings>(EMPTY_SETTINGS);
  const [server, setServer] = useState<ServerInfo | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [dialog, setDialog] = useState<"settings" | "history" | "trace" | null>(null);
  const [history, setHistory] = useState<Session[]>([]);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setSettings(loadSettings());
    setHistory(loadSessions());
    setTheme(loadTheme() ?? (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
    fetch("/api/health")
      .then((r) => r.json())
      .then((j: ServerInfo) => setServer(j))
      .catch(() => setServer({ serverLlm: null, serverSearch: null, feedbackEnabled: false }));
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  const persist = useCallback((s: Session) => {
    saveSession(s);
    setHistory(loadSessions());
  }, []);

  const onSession = useCallback(
    (s: Session, final: boolean) => {
      if (final) {
        setSession(s);
        setLive(null);
        persist(s);
      } else {
        setLive(s);
      }
    },
    [persist],
  );

  const { view, start, stop, reset } = useRun(onSession);

  // A run that ended without its final event (stopped, network error): keep what it found.
  useEffect(() => {
    if (!view.running && live) {
      const merged = reconcile(live, session);
      setSession(merged);
      setLive(null);
      persist(merged);
    }
  }, [view.running, live, session, persist]);

  const shown = live ?? session;
  const ranked = useMemo(() => (shown ? rankCandidates(shown) : []), [shown]);
  const rejected = shown?.candidates.filter((c) => c.status === "rejected") ?? [];
  const needsKey = server !== null && !server.serverLlm && !settings.llmKey.trim();

  const run = (s: Session, instruction?: string) => {
    setChanges([]);
    void start(s, settings, instruction);
  };

  /** Apply a local edit to a copy of the session; edits re-rank instantly, no model call. */
  const edit = (fn: (s: Session) => string | void) => {
    if (!session || view.running) return;
    const next = structuredClone(session);
    const change = fn(next);
    next.updatedAt = new Date().toISOString();
    setSession(next);
    persist(next);
    if (change) setChanges((c) => [...c, change]);
  };

  const begin = (description: string, excludes: string[]) => {
    if (needsKey) {
      setDialog("settings");
      return;
    }
    const s = createSession(description);
    for (const ex of excludes) addClue(s, { text: ex, polarity: "exclude", weight: 3, origin: "user" });
    setSession(s);
    reset();
    persist(s);
    run(s);
  };

  const answer = (text: string) => {
    if (!session?.pendingQuestion) return;
    const next = structuredClone(session);
    const q = next.pendingQuestion!.question.replace(/[？?]\s*$/, "");
    next.pendingQuestion = undefined;
    let instruction: string;
    if (text === "不记得了") {
      instruction = `用户对「${q}」的回答是：不记得了。换别的方式区分候选。`;
    } else {
      addClue(next, { text: `${q}：${text}`, origin: "answer", weight: 2 });
      instruction = `用户回答了「${q}」：${text}。请用这条新线索核对头部候选。`;
    }
    setSession(next);
    run(next, [instruction, ...changes].join("；"));
  };

  const top = ranked[0];
  const confirmed = shown?.confirmedCandidateId ? shown.candidates.find((c) => c.id === shown.confirmedCandidateId) : undefined;

  const share = async () => {
    const name = confirmed?.name ?? top?.name;
    if (!name || !shown) return;
    const text = `我只记得「${shown.description.slice(0, 60)}」，Glimpse 帮我找到了：${name}。${typeof window !== "undefined" ? window.location.origin : ""}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  };

  const contribute = async () => {
    if (!shown || !confirmed) return;
    await fetch("/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        description: shown.description,
        clues: shown.clues.filter((c) => c.origin !== "derived").map((c) => ({ text: c.text, polarity: c.polarity })),
        answer: confirmed.name,
        aliases: confirmed.aliases,
        kind: confirmed.kind ?? shown.targetKind,
        url: confirmed.url,
        foundRank: ranked.findIndex((c) => c.id === confirmed.id) + 1 || undefined,
      }),
    }).catch(() => undefined);
  };

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-line bg-paper/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4">
          <button
            type="button"
            onClick={() => {
              if (view.running) return;
              setSession(null);
              setChanges([]);
              reset();
            }}
            className="mr-auto flex items-center gap-2 font-bold tracking-tight"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink text-paper">G</span>
            Glimpse
          </button>
          {view.spans.length ? (
            <Button variant="ghost" onClick={() => setDialog("trace")} title="运行追踪">
              <Icon name="trace" /> <span className="hidden sm:inline">Trace</span>
            </Button>
          ) : null}
          <Button variant="ghost" onClick={() => setDialog("history")} title="历史">
            <Icon name="history" /> <span className="hidden sm:inline">历史</span>
          </Button>
          <Button variant="ghost" onClick={() => setDialog("settings")} title="设置">
            <Icon name="gear" /> <span className="hidden sm:inline">设置</span>
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              const t = theme === "dark" ? "light" : "dark";
              setTheme(t);
              saveTheme(t);
            }}
            aria-label="切换深浅色"
          >
            <Icon name={theme === "dark" ? "sun" : "moon"} />
          </Button>
          <a href={REPO} target="_blank" rel="noreferrer noopener" className="rounded-lg p-1.5 text-muted hover:bg-sunk hover:text-ink" aria-label="GitHub">
            <Icon name="github" />
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-24">
        {needsKey ? (
          <div className="mx-auto mt-6 max-w-2xl rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            这个部署没有提供公共额度。点右上角
            <button type="button" className="mx-1 font-semibold text-accent underline" onClick={() => setDialog("settings")}>
              设置
            </button>
            填一个模型 Key（DeepSeek、通义千问、OpenAI 等都行）就能用。
          </div>
        ) : null}

        {!shown ? (
          <Composer onStart={begin} disabled={view.running} />
        ) : (
          // Phones read top to bottom: memory and clues, then results, then the log.
          // Desktop: clues and log on the left, results on the right.
          <div className="mt-6 grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
            <aside className="space-y-6 lg:col-start-1 lg:row-start-1">
              <div className="rounded-2xl border border-line bg-surface p-4">
                <div className="text-xs font-medium text-muted">你记得的</div>
                <p className="mt-1 whitespace-pre-wrap text-sm">{shown.description}</p>
              </div>

              <CluePanel
                clues={shown.clues}
                disabled={view.running}
                onAdd={(text: string, polarity: Polarity) =>
                  edit((s) => {
                    addClue(s, { text, polarity, weight: 2, origin: "user" });
                    return `新增线索「${polarity === "include" ? "是" : "不是"}：${text}」`;
                  })
                }
                onRemove={(id) =>
                  edit((s) => {
                    const c = s.clues.find((x) => x.id === id);
                    removeClue(s, id);
                    return c ? `删除了线索「${c.text}」` : undefined;
                  })
                }
                onWeight={(id, weight: Clue["weight"]) =>
                  edit((s) => {
                    const c = s.clues.find((x) => x.id === id);
                    if (c) c.weight = weight;
                  })
                }
              />

              <div className="flex flex-wrap items-center gap-2">
                {view.running ? (
                  <Button onClick={stop}>
                    <Icon name="stop" /> 停止
                  </Button>
                ) : (
                  <Button variant={changes.length ? "primary" : "secondary"} onClick={() => session && run(session, changes.join("；") || undefined)} disabled={!session || needsKey}>
                    <Icon name="play" /> {changes.length ? `按新线索继续（${changes.length} 处改动）` : "继续找"}
                  </Button>
                )}
                {view.lastRun ? (
                  <span className="text-xs text-muted">
                    {view.lastRun.steps} 步 · {view.lastRun.usage.llmCalls} 次模型 · {((view.lastRun.usage.inputTokens + view.lastRun.usage.outputTokens) / 1000).toFixed(1)}k token
                    {view.lastRun.costUsd !== undefined ? ` · $${view.lastRun.costUsd.toFixed(3)}` : ""}
                  </span>
                ) : null}
              </div>

            </aside>

            <section className="min-w-0 space-y-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
              {view.error ? <div className="rounded-xl border border-bad/40 bg-bad/5 p-3 text-sm text-bad">{view.error}</div> : null}

              {shown.pendingQuestion && !view.running ? <QuestionCard question={shown.pendingQuestion} onAnswer={answer} /> : null}

              {!view.running && (confirmed || shown.status === "solved") && (confirmed ?? top) ? (
                <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-ok/40 bg-ok/5 p-4">
                  <Icon name="spark" className="h-5 w-5 text-ok" />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{confirmed ? `就是它：${confirmed.name}` : `很可能是：${top!.name}`}</div>
                    <div className="text-sm text-muted">{confirmed ? "已确认。" : "如果对，点「就是它」；不对就点「不是它」，再补点线索继续找。"}</div>
                  </div>
                  <Button onClick={share}>
                    <Icon name="copy" /> {copied ? "已复制" : "分享"}
                  </Button>
                  {confirmed && server?.feedbackEnabled ? (
                    <Button variant="ghost" onClick={contribute} title="匿名提交这条描述和答案，帮助改进评测集">
                      贡献为测试样本
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {!view.running && shown.status === "exhausted" && !confirmed ? (
                <div className="rounded-2xl border border-line bg-surface p-4 text-sm text-muted">
                  这次预算用完了还没有足够把握。可以补充一两条更具体的线索（平台、年份、某个画面），或者排除不对的候选，再点「继续找」。
                </div>
              ) : null}

              {ranked.length === 0 && view.running ? (
                <div className="flex items-center gap-2 rounded-2xl border border-dashed border-line p-6 text-sm text-muted">
                  <Spinner /> 正在拆线索、找候选…
                </div>
              ) : null}

              {ranked.map((c) => (
                <CandidateCard
                  key={c.id}
                  candidate={c}
                  clues={shown.clues}
                  sources={shown.sources}
                  confirmed={shown.confirmedCandidateId === c.id}
                  disabled={view.running}
                  onConfirm={() =>
                    edit((s) => {
                      s.confirmedCandidateId = c.id;
                      s.status = "confirmed";
                    })
                  }
                  onReject={() =>
                    edit((s) => {
                      rejectCandidate(s, c.id, "user", "用户说不是它");
                      if (s.status === "confirmed" || s.status === "solved") s.status = "idle";
                      return `用户排除了「${c.name}」`;
                    })
                  }
                />
              ))}

              {rejected.length ? (
                <details className="rounded-2xl border border-line bg-surface p-4 text-sm">
                  <summary className="cursor-pointer text-muted">已排除 {rejected.length} 个</summary>
                  <ul className="mt-2 space-y-1">
                    {rejected.map((c) => (
                      <li key={c.id} className="flex items-center gap-2">
                        <span className="line-through">{c.name}</span>
                        <span className="text-xs text-muted">{c.rejectedReason}</span>
                        <Button variant="ghost" className="ml-auto" disabled={view.running} onClick={() => edit((s) => void restoreCandidate(s, c.id))}>
                          <Icon name="undo" /> 恢复
                        </Button>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </section>

            <div className="min-w-0 lg:col-start-1 lg:row-start-2">
              <Activity activities={view.activities} thoughts={view.thoughts} running={view.running} />
            </div>
          </div>
        )}
      </main>

      <SettingsDialog
        open={dialog === "settings"}
        onClose={() => setDialog(null)}
        value={settings}
        server={server}
        onSave={(s) => {
          setSettings(s);
          saveSettings(s);
        }}
      />
      <HistoryDialog
        open={dialog === "history"}
        onClose={() => setDialog(null)}
        sessions={history}
        onOpen={(s) => {
          if (view.running) return;
          setSession(s);
          setChanges([]);
          reset();
          setDialog(null);
        }}
        onDelete={(id) => {
          deleteSession(id);
          setHistory(loadSessions());
        }}
      />
      <TraceDialog open={dialog === "trace"} onClose={() => setDialog(null)} spans={view.spans} run={view.lastRun} />
    </div>
  );
}
