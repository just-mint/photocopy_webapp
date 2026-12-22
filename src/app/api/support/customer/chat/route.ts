import { NextResponse, type NextRequest } from "next/server";
import { consumeDbRateLimit } from "@/auth/db-rate-limit";
import { getReadyDb } from "@/db";
import {
  getCustomerChatThread,
  sendCustomerChatMessage,
} from "@/server/support";
import {
  noStoreJson,
  readJsonBody,
  requireCustomerAccount,
} from "@/server/support-http";
import { notifyCounterSupportMessage } from "@/server/web-push";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { db } = await getReadyDb();
  const auth = await requireCustomerAccount(db, request);
  if (!auth.ok) return auth.response;

  const markRead = request.nextUrl.searchParams.get("markRead") !== "0";
  const { storage } = getFileStorage();
  const thread = await getCustomerChatThread(
    db,
    storage,
    auth.account.id,
    markRead,
  );
  return noStoreJson(thread);
}

export async function POST(request: NextRequest) {
  const { db } = await getReadyDb();
  const auth = await requireCustomerAccount(db, request);
  if (!auth.ok) return auth.response;

  const limit = await consumeDbRateLimit(
    db,
    `support-chat-cust:${auth.account.id}`,
    25,
    5 * 60 * 1000,
  );
  if (!limit.allowed) {
    return NextResponse.json(
      {
        error: `Bạn gửi tin nhắn hơi nhanh. Vui lòng thử lại sau ${limit.retryAfterSeconds} giây.`,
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
  const result = await sendCustomerChatMessage(
    db,
    storage,
    auth.account.id,
    body.data,
  );
  if (!result.ok) {
    return noStoreJson({ error: result.error }, result.status);
  }
  if (!result.data.duplicate) {
    await notifyCounterSupportMessage(db, {
      conversationId: result.data.conversationId,
      customerName: auth.account.displayName,
    });
  }
  return noStoreJson(result.data, result.data.duplicate ? 200 : 201);
}
