import { recordFailure } from "@/server/monitoring";
import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqualAscii } from "@/auth/order-access";
import {
  OWNER_COOKIE_NAME,
  getSessionSecret,
  verifySessionToken,
} from "@/auth/token-edge";
import { getReadyDb } from "@/db";
import { runCleanup } from "@/server/cleanup";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handleCleanup(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization") ?? "";
  const bearerToken = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";

  const authorizedByCronSecret = Boolean(
    cronSecret &&
      bearerToken &&
      timingSafeEqualAscii(bearerToken, cronSecret),
  );

  let authorizedByOwner = false;
  if (!authorizedByCronSecret) {
    const ownerToken = request.cookies.get(OWNER_COOKIE_NAME)?.value;
    const ownerAuth = await verifySessionToken(
      ownerToken,
      "owner",
      getSessionSecret(),
    );
    authorizedByOwner = ownerAuth.valid;
  }

  if (!authorizedByCronSecret && !authorizedByOwner) {
    return NextResponse.json(
      { error: "Cần quyền Chủ quán hoặc CRON_SECRET hợp lệ." },
      { status: 401 },
    );
  }

  const { db } = await getReadyDb();
  const { storage } = getFileStorage();
  const result = await runCleanup({ db, storage });
  if (result.failedPurgeGroups) recordFailure("cleanup");
  return NextResponse.json(result);
}

export async function GET(request: NextRequest) {
  return handleCleanup(request);
}

export async function POST(request: NextRequest) {
  return handleCleanup(request);
}
