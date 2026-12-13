import { NextResponse } from "next/server";
import { getReadyDb } from "@/db";
import { getVapidKeys } from "@/server/web-push";

export const dynamic = "force-dynamic";

export async function GET() {
  const { db } = await getReadyDb();
  const keys = await getVapidKeys(db);
  return NextResponse.json({ publicKey: keys.publicKey });
}
