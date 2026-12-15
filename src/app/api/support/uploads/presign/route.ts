import { NextResponse, type NextRequest } from "next/server";
import { consumeDbRateLimit } from "@/auth/db-rate-limit";
import { getClientIp } from "@/auth/http";
import { getReadyDb } from "@/db";
import { createSupportUploadTargets } from "@/server/support";
import {
  noStoreJson,
  readJsonBody,
  requireCounterSession,
  requireCustomerAccount,
} from "@/server/support-http";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const parsedBody = await readJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;

  const raw =
    typeof parsedBody.data === "object" && parsedBody.data !== null
      ? (parsedBody.data as Record<string, unknown>)
      : {};
  const scope = raw.scope === "counter" ? "counter" : "customer";

  const { db } = await getReadyDb();
  const { storage } = getFileStorage();

  if (scope === "counter") {
    const authErr = await requireCounterSession(request);
    if (authErr) return authErr;

    const ip = getClientIp(request);
    const limit = await consumeDbRateLimit(
      db,
      `support-presign-counter:${ip}`,
      40,
      10 * 60 * 1000,
    );
    if (!limit.allowed) {
      return NextResponse.json(
        {
          error: `Tải ảnh quá nhanh. Vui lòng thử lại sau ${limit.retryAfterSeconds} giây.`,
        },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        },
      );
    }

    const result = await createSupportUploadTargets(
      storage,
      { role: "counter" },
      raw,
    );
    if (!result.ok) {
      return noStoreJson({ error: result.error }, result.status);
    }
    return noStoreJson(result.data);
  }

  const custAuth = await requireCustomerAccount(db, request);
  if (!custAuth.ok) return custAuth.response;

  const limit = await consumeDbRateLimit(
    db,
    `support-presign-cust:${custAuth.account.id}`,
    30,
    10 * 60 * 1000,
  );
  if (!limit.allowed) {
    return NextResponse.json(
      {
        error: `Tải ảnh quá nhanh. Vui lòng thử lại sau ${limit.retryAfterSeconds} giây.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(limit.retryAfterSeconds) },
      },
    );
  }

  const result = await createSupportUploadTargets(
    storage,
    { role: "customer", customerAccountId: custAuth.account.id },
    raw,
  );
  if (!result.ok) {
    return noStoreJson({ error: result.error }, result.status);
  }
  return noStoreJson(result.data);
}
