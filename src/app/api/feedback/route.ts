import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

import { NextResponse } from "next/server";

import { feedbackSchema } from "@/core/schema";

export const runtime = "nodejs";

/**
 * Opt-in data loop: when a visitor confirms the answer and chooses to share
 * the case, it is appended to FEEDBACK_DIR/cases.jsonl in the same format as
 * eval/cases.jsonl, so confirmed real searches become regression cases.
 * Disabled unless FEEDBACK_DIR is set.
 */
export async function POST(req: Request) {
  const dir = process.env.FEEDBACK_DIR;
  if (!dir) return NextResponse.json({ stored: false, reason: "这个部署没有开启样本收集" });

  let body;
  try {
    body = feedbackSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "格式不对" }, { status: 400 });
  }

  const row = {
    id: `fb_${Date.now().toString(36)}`,
    kind: body.kind,
    description: body.description,
    clues: body.clues,
    answers: [body.answer, ...body.aliases],
    url: body.url,
    foundRank: body.foundRank,
    collectedAt: new Date().toISOString(),
  };
  await mkdir(dir, { recursive: true });
  await appendFile(path.join(dir, "cases.jsonl"), `${JSON.stringify(row)}\n`, "utf8");
  return NextResponse.json({ stored: true });
}
