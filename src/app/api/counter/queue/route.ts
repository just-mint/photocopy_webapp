import { NextResponse } from "next/server";
import { getReadyDb } from "@/db";
import { getCounterQueue } from "@/server/counter";

export const dynamic = "force-dynamic";

export async function GET() {
  const { db } = await getReadyDb();
  const queue = await getCounterQueue(db);
  return NextResponse.json(queue, {
    headers: { "Cache-Control": "no-store" },
  });
}
