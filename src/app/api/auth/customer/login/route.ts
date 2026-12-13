import { NextResponse, type NextRequest } from "next/server";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  CUSTOMER_SESSION_MAX_AGE_SECONDS,
  signCustomerSessionToken,
} from "@/auth/customer-session";
import {
  checkDbRateLimit,
  recordDbRateLimitFailure,
  resetDbRateLimit,
} from "@/auth/db-rate-limit";
import { getClientIp, isHttpsRequest } from "@/auth/http";
import { getSessionSecret } from "@/auth/token-edge";
import { getReadyDb } from "@/db";
import { authenticateCustomerAccount } from "@/server/customer-auth";

const LOGIN_MAX_ATTEMPTS = 8;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export async function POST(request: NextRequest) {
  const { db } = await getReadyDb();
  const ip = getClientIp(request);
  const limitKey = `customer-login:${ip}`;
  const rateCheck = await checkDbRateLimit(
    db,
    limitKey,
    LOGIN_MAX_ATTEMPTS,
    LOGIN_WINDOW_MS,
  );
  if (!rateCheck.allowed) {
    return NextResponse.json(
      {
        error: `Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ${rateCheck.retryAfterSeconds} giây.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu đăng nhập không hợp lệ." },
      { status: 400 },
    );
  }

  const result = await authenticateCustomerAccount(db, body);
  if (!result.ok) {
    await recordDbRateLimitFailure(
      db,
      limitKey,
      LOGIN_MAX_ATTEMPTS,
      LOGIN_WINDOW_MS,
    );
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }

  await resetDbRateLimit(db, limitKey);
  const token = await signCustomerSessionToken(
    result.account.id,
    getSessionSecret(),
  );

  const response = NextResponse.json({ account: result.account });
  response.cookies.set(CUSTOMER_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isHttpsRequest(request),
    maxAge: CUSTOMER_SESSION_MAX_AGE_SECONDS,
  });
  return response;
}
