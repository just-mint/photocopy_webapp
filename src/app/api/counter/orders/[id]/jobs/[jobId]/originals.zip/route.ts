import { and, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getReadyDb } from "@/db";
import { orders, printJobs } from "@/db/schema";
import { buildZipBuffer } from "@/server/zip";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const uuidSchema = z.string().uuid();

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string; jobId: string }> },
) {
  const { id, jobId } = await context.params;
  if (!uuidSchema.safeParse(id).success || !uuidSchema.safeParse(jobId).success) {
    return NextResponse.json(
      { error: "Mã đơn hoặc mã tệp không hợp lệ." },
      { status: 400 },
    );
  }

  const { db } = await getReadyDb();
  const [[orderRow], [jobRow]] = await Promise.all([
    db
      .select({
        id: orders.id,
        pickupCode: orders.pickupCode,
        filesPurgedAt: orders.filesPurgedAt,
      })
      .from(orders)
      .where(eq(orders.id, id))
      .limit(1),
    db
      .select()
      .from(printJobs)
      .where(and(eq(printJobs.id, jobId), eq(printJobs.orderId, id)))
      .limit(1),
  ]);

  if (!orderRow || !jobRow) {
    return NextResponse.json(
      { error: "Không tìm thấy tệp của đơn hàng." },
      { status: 404 },
    );
  }
  if (orderRow.filesPurgedAt !== null) {
    return NextResponse.json(
      { error: "Tệp của đơn này đã được tự động xóa sau 24 giờ." },
      { status: 410 },
    );
  }

  const { storage } = getFileStorage();
  try {
    const entries = await Promise.all(
      jobRow.r2OriginalKeys.map(async (key, idx) => ({
        filename: jobRow.originalFilenames[idx] ?? `image-${idx + 1}.jpg`,
        bytes: await storage.getObject(key),
      })),
    );
    const zipBytes = buildZipBuffer(entries);
    const safeCode = orderRow.pickupCode.replace(/[^a-zA-Z0-9]/g, "");

    return new NextResponse(Buffer.from(zipBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${safeCode}-originals.zip"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Không thể đọc tệp gốc từ kho lưu trữ." },
      { status: 404 },
    );
  }
}
