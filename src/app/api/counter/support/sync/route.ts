import { type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import { syncCounterSupport } from "@/server/support";
import {
  noStoreJson,
  readJsonBody,
  requireCounterSession,
} from "@/server/support-http";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const authErr = await requireCounterSession(request);
  if (authErr) return authErr;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const { db } = await getReadyDb();
  const { storage } = getFileStorage();
  const result = await syncCounterSupport(db, storage, body.data);
  if (!result.ok) {
    return noStoreJson({ error: result.error }, result.status);
  }
  return noStoreJson(result.data);
}
