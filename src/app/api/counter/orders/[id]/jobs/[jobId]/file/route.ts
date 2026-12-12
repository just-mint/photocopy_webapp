import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getReadyDb } from "@/db";
import { resolveJobFileKey } from "@/server/counter";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";

const uuidSchema = z.string().uuid();

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string; jobId: string }> },
) {
  const { id, jobId } = await context.params;
  if (!uuidSchema.safeParse(id).success || !uuidSchema.safeParse(jobId).success) {
    return NextResponse.json(
      { error: "Mã đơn hoặc mã tệp không hợp lệ." },
      { status: 400 },
    );
  }

  const rawKind = request.nextUrl.searchParams.get("kind");
  const kind = rawKind === "original" ? "original" : "print_pdf";
  const index = Number(request.nextUrl.searchParams.get("index") ?? "0") || 0;

  const { db } = await getReadyDb();
  const resolved = await resolveJobFileKey(db, id, jobId, kind, index);
  if ("error" in resolved) {
    return NextResponse.json(
      { error: resolved.error },
      { status: resolved.status },
    );
  }

  const { storage } = getFileStorage();
  const readUrl = await storage.getReadUrl(resolved.key, 900);
  return NextResponse.redirect(new URL(readUrl, request.url));
}
