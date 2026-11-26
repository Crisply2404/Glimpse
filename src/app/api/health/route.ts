import { NextResponse } from "next/server";

import { settingsFromEnv } from "@/core/config";

export const dynamic = "force-dynamic";

/** Tells the UI whether visitors can use the server's keys or must bring their own. */
export function GET() {
  const server = settingsFromEnv();
  return NextResponse.json({
    ok: true,
    serverLlm: server ? { model: server.llm.model } : null,
    serverSearch: server?.search ? server.search.provider : null,
    feedbackEnabled: Boolean(process.env.FEEDBACK_DIR),
  });
}
