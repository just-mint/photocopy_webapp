import { NextResponse, type NextRequest } from "next/server";
import { consumeDbRateLimit } from "@/auth/db-rate-limit";
import { getReadyDb } from "@/db";
import {
  createCustomerBugReport,
  listCustomerBugReports,
} from "@/server/support";
import {
  noStoreJson,
  readJsonBody,
  requireCustomerAccount,
} from "@/server/support-http";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { db } = await getReadyDb();
  const auth = await requireCustomerAccount(db, request);
  if (!auth.ok) return auth.response;

  const markRead = request.nextUrl.searchParams.get("markRead") !== "0";
  const { storage } = getFileStorage();
  const bugs = await listCustomerBugReports(
    db,
    storage,
    auth.account.id,
    markRead,
  );
  return noStoreJson({ bugs });
}

export async function POST(request: NextRequest) {
  const { db } = await getReadyDb();
  const auth = await requireCustomerAccount(db, request);
  if (!auth.ok) return auth.response;

  const limit = await consumeDbRateLimit(
    db,
    `support-bug-cust:${auth.account.id}`,
    8,
    15 * 60 * 1000,
  );
  if (!limit.allowed) {
    return NextResponse.json(
      {
        error: `Bạn đã gửi nhiều báo lỗi liên tiếp. Vui lòng thử lại sau ${limit.retryAfterSeconds} giây.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(limit.retryAfterSeconds) },
      },
    );
  }

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const { storage } = getFileStorage();
  const result = await createCustomerBugReport(
    db,
    storage,
    auth.account.id,
    body.data,
  );
  if (!result.ok) {
    return noStoreJson({ error: result.error }, result.status);
  }
  return noStoreJson(result.data, 201);
}
