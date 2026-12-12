import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { getReadyDb } from "@/db";
import { getOwnerSettings, updateOwnerSettings } from "@/server/owner";

export const dynamic = "force-dynamic";

export async function GET() {
  const { db } = await getReadyDb();
  const settings = await getOwnerSettings(db);
  return NextResponse.json(settings, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function PUT(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu cài đặt không hợp lệ." },
      { status: 400 },
    );
  }

  try {
    const { db } = await getReadyDb();
    const updated = await updateOwnerSettings(db, body);
    return NextResponse.json({ ok: true, settings: updated });
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message ?? "Dữ liệu cài đặt chưa hợp lệ." },
        { status: 400 },
      );
    }
    const message =
      err instanceof Error ? err.message : "Không thể lưu cài đặt.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
