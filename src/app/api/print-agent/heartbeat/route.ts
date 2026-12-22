import { NextResponse, type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import {
  recordAgentHeartbeat,
  verifyPrintAgentToken,
} from "@/server/print-dispatch";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const { db } = await getReadyDb();
  const authorized = await verifyPrintAgentToken(
    db,
    request.headers.get("authorization"),
  );
  if (!authorized) {
    return NextResponse.json(
      { error: "Khóa xác thực Print Agent không hợp lệ." },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu heartbeat không hợp lệ." },
      { status: 400 },
    );
  }

  const result = await recordAgentHeartbeat(db, body);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json({
    ok: true,
    printerCount: result.printerCount,
    isOpen: result.isOpen,
    dryRun: result.dryRun,
    serverTime: new Date().toISOString(),
  });
}
