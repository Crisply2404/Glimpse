"use client";

import { useCallback, useRef, useState } from "react";

import type { AgentEvent, RunRecord, Session, Span, ToolActivity } from "@/core/types";

import { byokHeaders, type ClientSettings } from "./storage";

export type RunView = {
  running: boolean;
  activities: ToolActivity[];
  thoughts: Array<{ step: number; text: string }>;
  spans: Span[];
  lastRun?: RunRecord;
  error?: string;
};

const IDLE: RunView = { running: false, activities: [], thoughts: [], spans: [] };

/**
 * Streams one agent run from /api/run. `onSession` receives display snapshots
 * while running and the full session at the end.
 */
export function useRun(onSession: (session: Session, final: boolean) => void) {
  const [view, setView] = useState<RunView>(IDLE);
  const abortRef = useRef<AbortController | null>(null);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const start = useCallback(
    async (session: Session, settings: ClientSettings, instruction?: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setView({ ...IDLE, running: true });

      const apply = (e: AgentEvent) => {
        switch (e.type) {
          case "tool":
            setView((v) => {
              const i = v.activities.findIndex((a) => a.callId === e.activity.callId);
              const activities = i < 0 ? [...v.activities, e.activity] : v.activities.map((a, j) => (j === i ? e.activity : a));
              return { ...v, activities };
            });
            break;
          case "step":
            if (e.thought) setView((v) => ({ ...v, thoughts: [...v.thoughts, { step: e.step, text: e.thought! }] }));
            break;
          case "span":
            setView((v) => ({ ...v, spans: [...v.spans, e.span] }));
            break;
          case "session":
            onSession(e.session, false);
            break;
          case "done":
            onSession(e.session, true);
            setView((v) => ({ ...v, running: false, spans: e.spans, lastRun: e.run }));
            break;
          case "error":
            setView((v) => ({ ...v, error: e.message }));
            break;
        }
      };

      try {
        const res = await fetch("/api/run", {
          method: "POST",
          headers: { "content-type": "application/json", ...byokHeaders(settings) },
          body: JSON.stringify({ session, instruction }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `请求失败（HTTP ${res.status}）`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              apply(JSON.parse(line) as AgentEvent);
            } catch {
              /* skip a malformed line */
            }
          }
        }
      } catch (e) {
        if (controller.signal.aborted) {
          setView((v) => ({ ...v, error: "已停止。可以修改线索后继续。" }));
        } else {
          setView((v) => ({ ...v, error: e instanceof Error ? e.message : String(e) }));
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setView((v) => ({ ...v, running: false }));
      }
    },
    [onSession],
  );

  const reset = useCallback(() => setView(IDLE), []);

  return { view, start, stop, reset };
}
