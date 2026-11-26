"use client";

import { useState } from "react";

import { Button, Icon } from "./ui";

const EXAMPLES = [
  "小时候在手机上玩过一个游戏，你控制的是一滩水，靠倾斜屏幕让它流过各种机关",
  "一部电影：几个陌生人醒来发现被关在一个个立方体房间里，有的房间有致命陷阱",
  "一个命令行工具，能在终端里看哪个文件夹最占磁盘空间，可以用方向键进出目录",
  "一本小说，主角做了提高智力的实验手术，同时做手术的还有一只小白鼠",
  "一个网站，可以转动地球仪，点上面的绿点收听世界各地的电台",
];

export function Composer({ onStart, disabled }: { onStart: (description: string, excludes: string[]) => void; disabled?: boolean }) {
  const [description, setDescription] = useState("");
  const [excludes, setExcludes] = useState("");
  const ready = description.trim().length >= 4 && !disabled;

  const submit = () => {
    if (!ready) return;
    const ex = excludes
      .split(/[\n,，;；、]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    onStart(description.trim(), ex);
  };

  return (
    <section className="mx-auto max-w-2xl pt-10 sm:pt-16">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">想不起名字？</h1>
      <p className="mt-2 text-muted">
        说说你还记得什么：画面、情节、平台、大概年份都行。Glimpse 会把你的记忆拆成线索，去网上找证据，逐条核对，告诉你最可能是什么、凭什么。
      </p>

      <div className="mt-6 rounded-2xl border border-line bg-surface p-4 shadow-sm focus-within:border-accent">
        <label htmlFor="desc" className="sr-only">
          描述
        </label>
        <textarea
          id="desc"
          rows={4}
          maxLength={900}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
          }}
          placeholder="例如：一个 2010 年左右的手机游戏，控制一滩水，倾斜屏幕让它流动……"
          className="w-full resize-none bg-transparent text-base leading-relaxed outline-none placeholder:text-muted/70"
        />
        <div className="mt-2 flex flex-col gap-2 border-t border-line pt-3 sm:flex-row sm:items-center">
          <label className="flex flex-1 items-center gap-2 text-sm text-muted">
            <span className="shrink-0">我确定不是</span>
            <input
              value={excludes}
              onChange={(e) => setExcludes(e.target.value)}
              placeholder="可选，例如：像素风，Where's My Water"
              className="min-w-0 flex-1 rounded-md bg-sunk px-2 py-1 text-ink outline-none placeholder:text-muted/60 focus:ring-1 focus:ring-accent"
            />
          </label>
          <Button variant="primary" onClick={submit} disabled={!ready} className="px-4">
            <Icon name="search" /> 开始找
          </Button>
        </div>
      </div>

      <div className="mt-6">
        <div className="text-xs font-medium uppercase tracking-wide text-muted">试试这些</div>
        <div className="mt-2 flex flex-col gap-2">
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => setDescription(ex)}
              className="rounded-lg border border-line bg-surface px-3 py-2 text-left text-sm text-muted transition hover:border-accent hover:text-ink"
            >
              {ex}
            </button>
          ))}
        </div>
      </div>

      <ol className="mt-10 grid gap-3 text-sm sm:grid-cols-3">
        {[
          ["拆线索", "把一段模糊描述拆成几条能单独核对的事实，你可以改。"],
          ["找证据", "搜全网、查 Steam / App Store / 维基等目录，读原文。"],
          ["逐条核对", "每条线索都要有原文引用才算数，排名由证据算出来。"],
        ].map(([t, d], i) => (
          <li key={t} className="rounded-xl border border-line bg-surface/60 p-3">
            <div className="font-semibold">
              <span className="mr-1.5 text-accent">{i + 1}</span>
              {t}
            </div>
            <p className="mt-1 text-muted">{d}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
