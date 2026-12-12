import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { handlePinLoginRequest } from "@/auth/http";
import {
  COUNTER_COOKIE_NAME,
  COUNTER_SESSION_MAX_AGE_SECONDS,
} from "@/auth/token-edge";
import { getReadyDb } from "@/db";
import { shopSettings } from "@/db/schema";

export async function POST(request: NextRequest) {
  return handlePinLoginRequest(request, {
    role: "counter",
    cookieName: COUNTER_COOKIE_NAME,
    maxAgeSeconds: COUNTER_SESSION_MAX_AGE_SECONDS,
    wrongPinLabel: "Mã PIN quầy",
    getExpectedPinHash: async () => {
      const { db } = await getReadyDb();
      const [settings] = await db
        .select({ counterPinHash: shopSettings.counterPinHash })
        .from(shopSettings)
        .where(eq(shopSettings.id, 1))
        .limit(1);
      return settings?.counterPinHash;
    },
  });
}
