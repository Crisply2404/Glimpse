"use client";

import { useState } from "react";

import type { Clue, RankedCandidate, Source, Verdict } from "@/core/types";

import { Button, Icon, hostOf } from "./ui";

const KIND: Record<string, string> = {
  game: "游戏",
  movie: "电影",
  tv: "剧集",
  book: "书",
  software: "软件",
  website: "网站",
  music: "音乐",
  product: "产品",
  other: "其他",
};

const MARK: Record<Verdict, { icon: "check" | "x" | "help"; cls: string; label: string }> = {
  consistent: { icon: "check", cls: "text-ok bg-ok/10", label: "符合" },
  inconsistent: { icon: "x", cls: "text-bad bg-bad/10", label: "不符" },
  unknown: { icon: "help", cls: "text-muted bg-sunk", label: "未核实" },
};

function Thumb({ src, name }: { src?: string; name: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) {
    return <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-sunk text-lg font-bold text-muted">{name.slice(0, 1).toUpperCase()}</div>;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" onError={() => setBroken(true)} referrerPolicy="no-referrer" className="h-14 w-14 shrink-0 rounded-lg bg-sunk object-cover" />;
}

export function CandidateCard(props: {
  candidate: RankedCandidate;
  clues: Clue[];
  sources: Record<string, Source>;
  confirmed: boolean;
  disabled?: boolean;
  onConfirm: () => void;
  onReject: () => void;
}) {
  const c = props.candidate;
  const [open, setOpen] = useState(c.rank === 1);
  const pct = Math.round(c.confidence * 100);
  const checked = props.clues.filter((cl) => (c.checks[cl.id]?.verdict ?? "unknown") !== "unknown").length;

  return (
    <article className={`rounded-2xl border bg-surface p-4 animate-rise ${props.confirmed ? "border-ok ring-2 ring-ok/30" : "border-line"}`}>
      <div className="flex gap-3">
        <Thumb src={c.imageUrl} name={c.name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="truncate text-base font-semibold">
                <span className="mr-1.5 text-muted">#{c.rank}</span>
                {c.name}
              </h3>
              <div className="text-xs text-muted">
                {[c.kind ? KIND[c.kind] : "", c.year, c.aliases.slice(0, 2).join(" / ")].filter(Boolean).join(" · ")}
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-lg font-bold tabular-nums">{pct}%</div>
              <div className="text-[11px] text-muted">
                核对 {checked}/{props.clues.length}
              </div>
            </div>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunk" aria-hidden>
            <div className={`h-full rounded-full transition-all duration-500 ${pct >= 70 ? "bg-ok" : "bg-accent"}`} style={{ width: `${Math.max(2, pct)}%` }} />
          </div>
          {c.summary ? <p className="mt-2 text-sm text-muted">{c.summary}</p> : null}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1">
        {props.clues.map((cl) => {
          const m = MARK[c.checks[cl.id]?.verdict ?? "unknown"];
          return (
            <span key={cl.id} className={`inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-xs ${m.cls}`} title={`${m.label}：${cl.text}`}>
              <Icon name={m.icon} className="h-3 w-3 shrink-0" />
              <span className="truncate">
                {cl.polarity === "exclude" ? "不是" : ""}
                {cl.text}
              </span>
            </span>
          );
        })}
      </div>

      {open ? (
        <ul className="mt-3 space-y-2 border-t border-line pt-3 text-sm">
          {props.clues.map((cl) => {
            const check = c.checks[cl.id];
            if (!check || check.verdict === "unknown") return null;
            const src = check.sourceId ? props.sources[check.sourceId] : undefined;
            const m = MARK[check.verdict];
            return (
              <li key={cl.id} className="flex gap-2">
                <span className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded ${m.cls}`}>
                  <Icon name={m.icon} className="h-3 w-3" />
                </span>
                <div className="min-w-0">
                  <div>
                    <span className="font-medium">{cl.text}</span>
                    {check.note ? <span className="text-muted"> — {check.note}</span> : null}
                  </div>
                  {check.quote ? (
                    <blockquote className="mt-0.5 border-l-2 border-line pl-2 text-xs italic text-muted">
                      “{check.quote}”
                      {src ? (
                        <a href={src.url} target="_blank" rel="noreferrer noopener" className="ml-1 not-italic text-accent hover:underline">
                          {hostOf(src.url)}
                        </a>
                      ) : null}
                    </blockquote>
                  ) : null}
                </div>
              </li>
            );
          })}
          {Object.values(c.checks).every((ch) => ch.verdict === "unknown") ? <li className="text-muted">还没有核实过的线索。</li> : null}
        </ul>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant={props.confirmed ? "secondary" : "primary"} onClick={props.onConfirm} disabled={props.disabled}>
          <Icon name="check" /> {props.confirmed ? "已确认" : "就是它"}
        </Button>
        <Button onClick={props.onReject} disabled={props.disabled}>
          <Icon name="x" /> 不是它
        </Button>
        <Button variant="ghost" onClick={() => setOpen((v) => !v)}>
          <Icon name="down" className={`h-4 w-4 transition ${open ? "rotate-180" : ""}`} /> 证据
        </Button>
        {c.url ? (
          <a href={c.url} target="_blank" rel="noreferrer noopener" className="ml-auto inline-flex items-center gap-1 text-xs text-muted hover:text-accent">
            {hostOf(c.url)} <Icon name="external" className="h-3 w-3" />
          </a>
        ) : null}
      </div>
    </article>
  );
}
