import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { handlePinLoginRequest } from "@/auth/http";
import {
  COUNTER_COOKIE_NAME,
  OWNER_COOKIE_NAME,
  OWNER_SESSION_MAX_AGE_SECONDS,
  getSessionSecret,
  verifySessionToken,
} from "@/auth/token-edge";
import { getReadyDb } from "@/db";
import { shopSettings } from "@/db/schema";

export async function POST(request: NextRequest) {
  const counterToken = request.cookies.get(COUNTER_COOKIE_NAME)?.value;
  const counterAuth = await verifySessionToken(
    counterToken,
    "counter",
    getSessionSecret(),
  );
  if (!counterAuth.valid) {
    return NextResponse.json(
      { error: "Vui lòng đăng nhập mã PIN quầy trước." },
      { status: 401 },
    );
  }

  return handlePinLoginRequest(request, {
    role: "owner",
    cookieName: OWNER_COOKIE_NAME,
    maxAgeSeconds: OWNER_SESSION_MAX_AGE_SECONDS,
    wrongPinLabel: "Mã PIN chủ quán",
    getExpectedPinHash: async () => {
      const { db } = await getReadyDb();
      const [settings] = await db
        .select({ ownerPinHash: shopSettings.ownerPinHash })
        .from(shopSettings)
        .where(eq(shopSettings.id, 1))
        .limit(1);
      return settings?.ownerPinHash;
    },
  });
}
