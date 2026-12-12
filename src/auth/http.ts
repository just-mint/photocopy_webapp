import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { verifyPin } from "./pin";
import { pinRateLimiter } from "./rate-limit";
import {
  getSessionSecret,
  signSessionToken,
  type SessionRole,
} from "./token-edge";

export function getClientIp(request: NextRequest | Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) {
      return first;
    }
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp;
  }
  return "127.0.0.1";
}

export function isHttpsRequest(request: NextRequest | Request): boolean {
  const proto = request.headers.get("x-forwarded-proto");
  if (proto) {
    return proto.split(",")[0]?.trim() === "https";
  }
  return request.url.startsWith("https://");
}

const pinBodySchema = z.object({
  pin: z.string().trim().min(1, "Vui lòng nhập mã PIN."),
});

interface PinLoginOptions {
  role: SessionRole;
  cookieName: string;
  maxAgeSeconds: number;
  wrongPinLabel: string;
  getExpectedPinHash: () => Promise<string | undefined>;
}

/**
 * Shared rate-limited PIN verification and cookie issuance for Counter and Owner logins.
 */
export async function handlePinLoginRequest(
  request: NextRequest,
  options: PinLoginOptions,
): Promise<NextResponse> {
  const ip = getClientIp(request);
  const limitKey = `${options.role}:${ip}`;
  const rateCheck = pinRateLimiter.check(limitKey);

  if (!rateCheck.allowed) {
    return NextResponse.json(
      {
        error: `Nhập sai quá nhiều lần. Vui lòng thử lại sau ${rateCheck.retryAfterSeconds} giây.`,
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
      { error: "Dữ liệu gửi lên không hợp lệ." },
      { status: 400 },
    );
  }

  const parsed = pinBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Thiếu mã PIN." },
      { status: 400 },
    );
  }

  const expectedHash = await options.getExpectedPinHash();
  if (!expectedHash || !verifyPin(parsed.data.pin, expectedHash)) {
    pinRateLimiter.recordFailure(limitKey);
    const updated = pinRateLimiter.check(limitKey);
    return NextResponse.json(
      {
        error:
          updated.remainingAttempts > 0
            ? `${options.wrongPinLabel} không đúng (còn ${updated.remainingAttempts} lần thử).`
            : `Nhập sai quá nhiều lần. Vui lòng thử lại sau ${updated.retryAfterSeconds} giây.`,
      },
      { status: 401 },
    );
  }

  pinRateLimiter.reset(limitKey);
  const token = await signSessionToken(
    options.role,
    options.maxAgeSeconds,
    getSessionSecret(),
  );

  const response = NextResponse.json({ ok: true });
  response.cookies.set(options.cookieName, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isHttpsRequest(request),
    maxAge: options.maxAgeSeconds,
  });
  return response;
}
