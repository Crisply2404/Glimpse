"use client";

import { useEffect, useState } from "react";

import { PRESETS, type ClientSettings, type SearchChoice } from "./storage";
import { Button, Dialog } from "./ui";

export type ServerInfo = { serverLlm: { model: string } | null; serverSearch: string | null; feedbackEnabled: boolean };

const field = "w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm outline-none focus:border-accent";

export function SettingsDialog(props: { open: boolean; onClose: () => void; value: ClientSettings; onSave: (s: ClientSettings) => void; server: ServerInfo | null }) {
  const [s, setS] = useState(props.value);
  // "Use the site's search" is only an option when the server has a search key.
  useEffect(() => {
    const v = props.value;
    setS(v.search === "server" && !props.server?.serverSearch ? { ...v, search: "none" } : v);
  }, [props.value, props.open, props.server]);
  const set = (patch: Partial<ClientSettings>) => setS((prev) => ({ ...prev, ...patch }));

  const choosePreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    set({ preset: id, llmBaseUrl: p?.baseUrl ?? "", llmModel: p?.model ?? "" });
  };

  const searchOptions: Array<{ id: SearchChoice; label: string }> = [
    ...(props.server?.serverSearch ? [{ id: "server" as const, label: `用本站的（${props.server.serverSearch}）` }] : []),
    { id: "tavily", label: "Tavily（我有 Key）" },
    { id: "brave", label: "Brave（我有 Key）" },
    { id: "none", label: "不用网页搜索，只查目录" },
  ];

  return (
    <Dialog open={props.open} onClose={props.onClose} title="设置">
      <div className="space-y-5 text-sm">
        <p className="rounded-lg bg-sunk p-3 text-muted">
          {props.server?.serverLlm
            ? `本站提供了公共额度（模型 ${props.server.serverLlm.model}），可以什么都不填直接用；用得多的话，填上自己的 Key 不受次数限制。`
            : "本站没有提供公共额度，需要填你自己的模型 Key。"}
          Key 只保存在这个浏览器里，每次请求经本站服务器转发给模型服务，服务器不保存、不记录。
        </p>

        <fieldset className="space-y-2">
          <legend className="font-semibold">模型（任何 OpenAI 兼容接口）</legend>
          <select value={s.preset} onChange={(e) => choosePreset(e.target.value)} className={field}>
            {PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          <input className={field} placeholder="API Key" type="password" autoComplete="off" value={s.llmKey} onChange={(e) => set({ llmKey: e.target.value })} />
          <div className="grid gap-2 sm:grid-cols-2">
            <input className={field} placeholder="Base URL" value={s.llmBaseUrl} onChange={(e) => set({ llmBaseUrl: e.target.value })} />
            <input className={field} placeholder="模型名" value={s.llmModel} onChange={(e) => set({ llmModel: e.target.value })} />
          </div>
          <p className="text-xs text-muted">需要支持工具调用（function calling）。模型名以服务商文档为准。</p>
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="font-semibold">网页搜索</legend>
          <select value={s.search} onChange={(e) => set({ search: e.target.value as SearchChoice })} className={field}>
            {searchOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          {s.search === "tavily" || s.search === "brave" ? (
            <input className={field} placeholder={`${s.search === "tavily" ? "Tavily" : "Brave"} API Key`} type="password" autoComplete="off" value={s.searchKey} onChange={(e) => set({ searchKey: e.target.value })} />
          ) : null}
          <p className="text-xs text-muted">Steam、App Store、维基百科、Open Library、GitHub 等目录不需要 Key，总是可用。Tavily 每月有 1000 次免费额度。</p>
        </fieldset>

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setS({ ...s, llmKey: "", searchKey: "" })}>
            清除 Key
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              props.onSave(s);
              props.onClose();
            }}
          >
            保存
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
