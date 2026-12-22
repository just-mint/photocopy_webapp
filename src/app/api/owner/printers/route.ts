import { NextResponse, type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import {
  deleteOrHideOwnerPrinter,
  getPrintAgentOverview,
  restoreHiddenPrinters,
  saveOwnerPrinters,
} from "@/server/print-dispatch";

export const dynamic = "force-dynamic";

export async function GET() {
  const { db } = await getReadyDb();
  const overview = await getPrintAgentOverview(db);
  return NextResponse.json(overview, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function PUT(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu máy in không hợp lệ." },
      { status: 400 },
    );
  }

  const { db } = await getReadyDb();
  const result = await saveOwnerPrinters(db, body);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json({ ok: true, printers: result.printers });
}

export async function PATCH() {
  const { db } = await getReadyDb();
  const result = await restoreHiddenPrinters(db);
  const overview = await getPrintAgentOverview(db);
  return NextResponse.json({
    ok: true,
    restoredCount: result.restoredCount,
    printers: overview.printers,
  });
}

export async function DELETE(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id") ?? "";
  const { db } = await getReadyDb();
  const result = await deleteOrHideOwnerPrinter(db, id);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, hidden: result.hidden });
}
