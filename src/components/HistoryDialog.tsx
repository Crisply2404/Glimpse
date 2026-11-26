"use client";

import { rankCandidates } from "@/core/scoring";
import type { Session } from "@/core/types";

import { Button, Dialog, Icon } from "./ui";

const STATUS: Record<Session["status"], string> = {
  idle: "未开始",
  running: "中断",
  needs_input: "等你回答",
  solved: "找到了",
  exhausted: "没找到",
  confirmed: "已确认",
  error: "出错",
};

export function HistoryDialog(props: { open: boolean; onClose: () => void; sessions: Session[]; onOpen: (s: Session) => void; onDelete: (id: string) => void }) {
  return (
    <Dialog open={props.open} onClose={props.onClose} title="最近的寻找">
      {props.sessions.length === 0 ? <p className="text-sm text-muted">还没有记录。记录只保存在这个浏览器里。</p> : null}
      <ul className="space-y-2">
        {props.sessions.map((s) => {
          const top = s.confirmedCandidateId ? s.candidates.find((c) => c.id === s.confirmedCandidateId) : rankCandidates(s)[0];
          return (
            <li key={s.id} className="flex items-start gap-2 rounded-xl border border-line p-3">
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => props.onOpen(s)}>
                <div className="line-clamp-2 text-sm">{s.description}</div>
                <div className="mt-1 text-xs text-muted">
                  {STATUS[s.status]}
                  {top ? ` · ${top.name}` : ""} · {new Date(s.updatedAt).toLocaleString()}
                </div>
              </button>
              <Button variant="danger" onClick={() => props.onDelete(s.id)} aria-label="删除">
                <Icon name="trash" />
              </Button>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
