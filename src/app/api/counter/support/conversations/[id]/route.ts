import { type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import {
  getCounterConversationDetail,
  sendCounterChatMessage,
} from "@/server/support";
import {
  noStoreJson,
  readJsonBody,
  requireCounterSession,
} from "@/server/support-http";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const authErr = await requireCounterSession(request);
  if (authErr) return authErr;

  const { id } = await context.params;
  const markRead = request.nextUrl.searchParams.get("markRead") !== "0";
  const { db } = await getReadyDb();
  const { storage } = getFileStorage();
  const result = await getCounterConversationDetail(db, storage, id, markRead);
  if (!result.ok) {
    return noStoreJson({ error: result.error }, result.status);
  }
  return noStoreJson(result.data);
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const authErr = await requireCounterSession(request);
  if (authErr) return authErr;

  const { id } = await context.params;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const { db } = await getReadyDb();
  const { storage } = getFileStorage();
  const result = await sendCounterChatMessage(db, storage, id, body.data);
  if (!result.ok) {
    return noStoreJson({ error: result.error }, result.status);
  }
  return noStoreJson(result.data, 201);
}
