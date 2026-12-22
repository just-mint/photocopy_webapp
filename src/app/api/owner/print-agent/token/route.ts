import { NextResponse } from "next/server";
import { getReadyDb } from "@/db";
import { generatePrintAgentToken } from "@/server/print-dispatch";

export const dynamic = "force-dynamic";

export async function POST() {
  const { db } = await getReadyDb();
  const { token } = await generatePrintAgentToken(db);
  return NextResponse.json(
    { ok: true, token },
    { headers: { "Cache-Control": "no-store" } },
  );
}
