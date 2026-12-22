import { type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import { syncCustomerChat } from "@/server/support";
import {
  noStoreJson,
  readJsonBody,
  requireCustomerAccount,
} from "@/server/support-http";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const { db } = await getReadyDb();
  const auth = await requireCustomerAccount(db, request);
  if (!auth.ok) return auth.response;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const { storage } = getFileStorage();
  const result = await syncCustomerChat(db, storage, auth.account, body.data);
  if (!result.ok) {
    return noStoreJson({ error: result.error }, result.status);
  }
  return noStoreJson(result.data);
}
