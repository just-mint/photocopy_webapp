import { NextResponse, type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import { cancelPrintDispatch } from "@/server/print-dispatch";

export const dynamic = "force-dynamic";

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const { db } = await getReadyDb();
  const result = await cancelPrintDispatch(db, id);

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.statusCode },
    );
  }

  return NextResponse.json({ ok: true });
}
