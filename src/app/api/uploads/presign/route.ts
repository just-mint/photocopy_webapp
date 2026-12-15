import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { consumeDbRateLimit } from "@/auth/db-rate-limit";
import { getClientIp } from "@/auth/http";
import { getReadyDb } from "@/db";
import {
  MAX_FILES_PER_IMAGE_JOB,
  MAX_PRINT_JOBS_PER_ORDER,
  MAX_FILE_SIZE_BYTES,
  classifyFile,
  sanitizeFilename,
} from "@/domain/files";
import { getBusinessDateVietnam } from "@/domain/pickup-code";
import { getFileStorage } from "@/storage";
import { getCurrentCustomerAccount } from "@/server/customer-auth";
import { issueUploadBatch } from "@/server/upload-batch";

const presignSchema = z.object({
  files: z
    .array(
      z.object({
        filename: z.string().trim().min(1).max(255),
        sizeBytes: z
          .number()
          .int()
          .min(1, "Tệp rỗng không thể tải lên.")
          .max(MAX_FILE_SIZE_BYTES, "Kích thước mỗi tệp tối đa 100 MB."),
      }),
    )
    .min(1, "Vui lòng chọn ít nhất 1 tệp.")
    .max(
      MAX_FILES_PER_IMAGE_JOB * MAX_PRINT_JOBS_PER_ORDER,
      "Quá nhiều tệp trong một đơn.",
    ),
});

export async function POST(request: NextRequest) {
  const { db } = await getReadyDb();
  const ip = getClientIp(request);
  const presignLimit = await consumeDbRateLimit(
    db,
    `presign-ip:${ip}`,
    60,
    15 * 60 * 1000,
  );
  if (!presignLimit.allowed) {
    return NextResponse.json(
      {
        error: `Tải tệp lên quá nhanh. Vui lòng thử lại sau ${presignLimit.retryAfterSeconds} giây.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(presignLimit.retryAfterSeconds) },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu tải lên không hợp lệ." },
      { status: 400 },
    );
  }

  const parsed = presignSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu tệp không hợp lệ." },
      { status: 400 },
    );
  }

  const businessDate = getBusinessDateVietnam();
  const { storage, adapter } = getFileStorage();
  if (process.env.VERCEL === "1" && adapter !== "r2") {
    return NextResponse.json(
      {
        error:
          "Máy chủ chưa cấu hình kho lưu trữ Cloudflare R2 (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME).",
      },
      { status: 503 },
    );
  }

  const targets = [];
  for (const file of parsed.data.files) {
    const classified = classifyFile(file.filename);
    if (!classified.allowed) {
      return NextResponse.json({ error: classified.error }, { status: 400 });
    }

    const sanitizedFilename = sanitizeFilename(file.filename);
    const key = `uploads/${businessDate}/${crypto.randomUUID()}-${sanitizedFilename}`;
    const target = await storage.createUploadTarget(
      key,
      classified.contentType,
      900,
    );

    targets.push({
      key: target.key,
      uploadUrl: target.uploadUrl,
      method: target.method,
      contentType: classified.contentType,
      jobKind: classified.jobKind,
      sanitizedFilename,
    });
  }

  const customer = await getCurrentCustomerAccount(db, request.cookies);
  const uploadProof = await issueUploadBatch(
    db,
    targets.map((target) => target.key),
    customer?.id ?? null,
  );
  return NextResponse.json({ targets, uploadProof });
}
