import { NextResponse, type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import {
  completePrintDispatch,
  verifyPrintAgentToken,
} from "@/server/print-dispatch";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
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
      { error: "Dữ liệu phản hồi không hợp lệ." },
      { status: 400 },
    );
  }

  const { id } = await context.params;
  const result = await completePrintDispatch(db, id, body);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.statusCode },
    );
  }

  return NextResponse.json({ ok: true });
}
