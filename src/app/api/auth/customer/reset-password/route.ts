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
import {
  burnPasswordResetOtp,
  normalizeRecoveryIdentifier,
  resetCustomerPasswordWithOtp,
} from "@/server/customer-auth";

const RESET_ID_MAX_ATTEMPTS = 5;
const RESET_IP_MAX_ATTEMPTS = 10;
const RESET_WINDOW_MS = 15 * 60 * 1000;

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu đặt lại mật khẩu không hợp lệ." },
      { status: 400 },
    );
  }

  const { db } = await getReadyDb();
  const ip = getClientIp(request);
  const ipKey = `reset-ip:${ip}`;
  const ipCheck = await checkDbRateLimit(
    db,
    ipKey,
    RESET_IP_MAX_ATTEMPTS,
    RESET_WINDOW_MS,
  );
  if (!ipCheck.allowed) {
    return NextResponse.json(
      {
        error: `Nhập sai OTP quá nhiều lần. Vui lòng thử lại sau ${ipCheck.retryAfterSeconds} giây.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(ipCheck.retryAfterSeconds) },
      },
    );
  }

  const rawId =
    body &&
    typeof body === "object" &&
    "identifier" in body &&
    typeof (body as { identifier?: unknown }).identifier === "string"
      ? (body as { identifier: string }).identifier
      : "";
  const normId = normalizeRecoveryIdentifier(rawId);
  const idKey = normId ? `reset-id:${normId}` : null;

  if (idKey) {
    const idCheck = await checkDbRateLimit(
      db,
      idKey,
      RESET_ID_MAX_ATTEMPTS,
      RESET_WINDOW_MS,
    );
    if (!idCheck.allowed) {
      return NextResponse.json(
        {
          error: `Tài khoản tạm khóa nhập OTP trong ${idCheck.retryAfterSeconds} giây do nhập sai nhiều lần.`,
        },
        {
          status: 429,
          headers: { "Retry-After": String(idCheck.retryAfterSeconds) },
        },
      );
    }
  }

  const result = await resetCustomerPasswordWithOtp(db, body);
  if (!result.ok) {
    await recordDbRateLimitFailure(
      db,
      ipKey,
      RESET_IP_MAX_ATTEMPTS,
      RESET_WINDOW_MS,
    );
    let remainingMsg = "";
    if (idKey) {
      const idAfter = await recordDbRateLimitFailure(
        db,
        idKey,
        RESET_ID_MAX_ATTEMPTS,
        RESET_WINDOW_MS,
      );
      if (idAfter.remainingAttempts === 0 && result.otpId) {
        await burnPasswordResetOtp(db, result.otpId);
        remainingMsg = " Mã OTP hiện tại đã bị vô hiệu hóa; vui lòng yêu cầu mã mới sau 15 phút.";
      } else if (idAfter.remainingAttempts > 0) {
        remainingMsg = ` (còn ${idAfter.remainingAttempts} lần thử)`;
      }
    }

    return NextResponse.json(
      { error: `${result.error}${remainingMsg}` },
      { status: result.status },
    );
  }

  await resetDbRateLimit(db, ipKey);
  if (idKey) {
    await resetDbRateLimit(db, idKey);
  }

  const token = await signCustomerSessionToken(
    result.account.id,
    getSessionSecret(),
  );
  const response = NextResponse.json({ ok: true, account: result.account });
  response.cookies.set(CUSTOMER_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isHttpsRequest(request),
    maxAge: CUSTOMER_SESSION_MAX_AGE_SECONDS,
  });
  return response;
}
