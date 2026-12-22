import { NextResponse, type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import {
  claimNextPrintDispatch,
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

  let body: unknown = {};
  const text = await request.text();
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      return NextResponse.json(
        { error: "JSON yêu cầu claim không hợp lệ." },
        { status: 400 },
      );
    }
  }

  const result = await claimNextPrintDispatch(db, request.url, body);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.statusCode },
    );
  }

  return NextResponse.json(
    { ok: true, dispatch: result.dispatch },
    { headers: { "Cache-Control": "no-store" } },
  );
}
