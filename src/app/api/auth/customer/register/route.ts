import { NextResponse, type NextRequest } from "next/server";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  CUSTOMER_SESSION_MAX_AGE_SECONDS,
  signCustomerSessionToken,
} from "@/auth/customer-session";
import { consumeDbRateLimit } from "@/auth/db-rate-limit";
import { getClientIp, isHttpsRequest } from "@/auth/http";
import { getSessionSecret } from "@/auth/token-edge";
import { getReadyDb } from "@/db";
import { registerCustomerAccount } from "@/server/customer-auth";
import { verifyTurnstileToken } from "@/server/turnstile";

export async function POST(request: NextRequest) {
  const { db } = await getReadyDb();
  const ip = getClientIp(request);
  const rateCheck = await consumeDbRateLimit(
    db,
    `customer-register:${ip}`,
    10,
    15 * 60 * 1000,
  );
  if (!rateCheck.allowed) {
    return NextResponse.json(
      {
        error: `Thao tác quá nhanh. Vui lòng thử lại sau ${rateCheck.retryAfterSeconds} giây.`,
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
      { error: "Dữ liệu đăng ký không hợp lệ." },
      { status: 400 },
    );
  }

  const captchaToken =
    body &&
    typeof body === "object" &&
    "captchaToken" in body &&
    typeof (body as { captchaToken?: unknown }).captchaToken === "string"
      ? (body as { captchaToken: string }).captchaToken
      : undefined;

  const captchaCheck = await verifyTurnstileToken(captchaToken, ip);
  if (!captchaCheck.ok) {
    return NextResponse.json({ error: captchaCheck.error }, { status: 400 });
  }

  const result = await registerCustomerAccount(db, body);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  const token = await signCustomerSessionToken(
    result.account.id,
    getSessionSecret(),
  );

  const response = NextResponse.json(
    { account: result.account },
    { status: 201 },
  );
  response.cookies.set(CUSTOMER_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isHttpsRequest(request),
    maxAge: CUSTOMER_SESSION_MAX_AGE_SECONDS,
  });
  return response;
}
