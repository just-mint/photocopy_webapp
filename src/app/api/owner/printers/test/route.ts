import { NextResponse, type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import { createTestPrintDispatch } from "@/server/print-dispatch";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu in thử không hợp lệ." },
      { status: 400 },
    );
  }

  const { db } = await getReadyDb();
  const result = await createTestPrintDispatch(db, body);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.statusCode },
    );
  }

  return NextResponse.json(
    { ok: true, dispatch: result.dispatch },
    { status: 201 },
  );
}
