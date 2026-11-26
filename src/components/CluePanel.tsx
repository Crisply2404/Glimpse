"use client";

import { useState } from "react";

import type { Clue, Polarity } from "@/core/types";

import { Button, Icon } from "./ui";

const ORIGIN: Record<Clue["origin"], string> = { user: "你写的", derived: "从描述拆出", answer: "你的回答" };

export function CluePanel(props: {
  clues: Clue[];
  disabled?: boolean;
  onAdd: (text: string, polarity: Polarity) => void;
  onRemove: (id: string) => void;
  onWeight: (id: string, weight: Clue["weight"]) => void;
}) {
  const [text, setText] = useState("");
  const [polarity, setPolarity] = useState<Polarity>("include");

  const add = () => {
    if (!text.trim()) return;
    props.onAdd(text.trim(), polarity);
    setText("");
  };

  return (
    <div>
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold">线索</h2>
        <span className="text-xs text-muted">点圆点调确定度</span>
      </div>
      {props.clues.length === 0 ? <p className="mt-2 text-sm text-muted">规划器会先把你的描述拆成线索……</p> : null}
      <ul className="mt-2 space-y-1.5">
        {props.clues.map((c) => (
          <li key={c.id} className="group flex items-start gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm animate-rise">
            <span
              className={`mt-0.5 shrink-0 rounded px-1 text-[11px] font-semibold ${c.polarity === "include" ? "bg-ok/10 text-ok" : "bg-bad/10 text-bad"}`}
              title={c.polarity === "include" ? "是" : "不是"}
            >
              {c.polarity === "include" ? "是" : "不是"}
            </span>
            <span className="min-w-0 flex-1">
              <span className="break-words">{c.text}</span>
              <span className="ml-1.5 text-[11px] text-muted">{ORIGIN[c.origin]}</span>
            </span>
            <span className="flex shrink-0 items-center gap-0.5 pt-1" aria-label={`确定度 ${c.weight}`}>
              {([1, 2, 3] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  disabled={props.disabled}
                  onClick={() => props.onWeight(c.id, w)}
                  title={["好像是", "大概是", "很确定"][w - 1]}
                  className={`h-2.5 w-2.5 rounded-full border border-accent/60 ${w <= c.weight ? "bg-accent" : "bg-transparent"} disabled:opacity-50`}
                />
              ))}
            </span>
            <button
              type="button"
              disabled={props.disabled}
              onClick={() => props.onRemove(c.id)}
              className="shrink-0 rounded p-0.5 text-muted opacity-60 hover:bg-sunk hover:text-bad group-hover:opacity-100 disabled:hidden"
              aria-label="删除这条线索"
            >
              <Icon name="x" className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-3 flex gap-1.5">
        <button
          type="button"
          onClick={() => setPolarity((p) => (p === "include" ? "exclude" : "include"))}
          className={`shrink-0 rounded-lg border border-line px-2 text-xs font-semibold ${polarity === "include" ? "text-ok" : "text-bad"}`}
          aria-label="切换 是/不是"
        >
          {polarity === "include" ? "是" : "不是"}
        </button>
        <input
          value={text}
          disabled={props.disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
          placeholder="又想起什么了？"
          maxLength={150}
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm outline-none focus:border-accent disabled:opacity-50"
        />
        <Button onClick={add} disabled={props.disabled || !text.trim()} aria-label="添加线索">
          <Icon name="plus" />
        </Button>
      </div>
    </div>
  );
}
