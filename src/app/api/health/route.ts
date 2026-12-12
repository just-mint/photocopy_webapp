import { NextResponse } from "next/server";
import { getReadyDb } from "@/db";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";

export async function GET() {
  const { adapter: dbAdapter } = await getReadyDb();
  const { adapter: storageAdapter } = getFileStorage();
  return NextResponse.json({
    ok: true,
    dbAdapter,
    storageAdapter,
  });
}
