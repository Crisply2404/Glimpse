"use client";

import { useState } from "react";

import type { PendingQuestion } from "@/core/types";

import { Button, Icon } from "./ui";

export function QuestionCard({ question, onAnswer, disabled }: { question: PendingQuestion; onAnswer: (answer: string) => void; disabled?: boolean }) {
  const [text, setText] = useState("");
  return (
    <div className="rounded-2xl border border-accent/40 bg-accent/5 p-4 animate-rise">
      <div className="flex items-center gap-2 text-sm font-semibold text-accent">
        <Icon name="ask" /> 帮我缩小范围
      </div>
      <p className="mt-1.5">{question.question}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {question.options.map((o) => (
          <Button key={o} onClick={() => onAnswer(o)} disabled={disabled}>
            {o}
          </Button>
        ))}
        <Button variant="ghost" onClick={() => onAnswer("不记得了")} disabled={disabled}>
          不记得了
        </Button>
      </div>
      <div className="mt-2 flex gap-1.5">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && text.trim() && onAnswer(text.trim())}
          placeholder="或者自己回答"
          maxLength={120}
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm outline-none focus:border-accent"
        />
        <Button variant="primary" disabled={disabled || !text.trim()} onClick={() => onAnswer(text.trim())}>
          回答
        </Button>
      </div>
    </div>
  );
}
