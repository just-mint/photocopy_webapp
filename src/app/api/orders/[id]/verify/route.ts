import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  checkDbRateLimit,
  recordDbRateLimitFailure,
  resetDbRateLimit,
} from "@/auth/db-rate-limit";
import { getClientIp, isHttpsRequest } from "@/auth/http";
import {
  CUSTOMER_COOKIE_MAX_AGE_SECONDS,
  ORDER_VERIFIED_COOKIE,
  appendVerifiedOrderCookie,
  timingSafeEqualAscii,
} from "@/auth/order-access";
import { getReadyDb } from "@/db";
import { orders } from "@/db/schema";

const VERIFY_MAX_ATTEMPTS = 5;
const VERIFY_WINDOW_MS = 15 * 60 * 1000;

const uuidSchema = z.string().uuid();
const verifySchema = z.object({
  phoneLast4: z
    .string()
    .trim()
    .regex(/^\d{4}$/, "Vui lòng nhập đúng 4 số cuối điện thoại."),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: "Mã đơn hàng không hợp lệ." },
      { status: 400 },
    );
  }

  const { db } = await getReadyDb();
  const ip = getClientIp(request);
  const limitKey = `order-verify:${ip}:${id}`;
  const rateCheck = await checkDbRateLimit(
    db,
    limitKey,
    VERIFY_MAX_ATTEMPTS,
    VERIFY_WINDOW_MS,
  );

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

  const parsed = verifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Vui lòng nhập đúng 4 số cuối điện thoại.",
      },
      { status: 400 },
    );
  }

  const [orderRow] = await db
    .select({ id: orders.id, phoneLast4: orders.phoneLast4 })
    .from(orders)
    .where(eq(orders.id, id))
    .limit(1);

  if (!orderRow) {
    return NextResponse.json(
      { error: "Không tìm thấy đơn hàng." },
      { status: 404 },
    );
  }

  if (!timingSafeEqualAscii(parsed.data.phoneLast4, orderRow.phoneLast4)) {
    const updated = await recordDbRateLimitFailure(
      db,
      limitKey,
      VERIFY_MAX_ATTEMPTS,
      VERIFY_WINDOW_MS,
    );
    return NextResponse.json(
      {
        error:
          updated.remainingAttempts > 0
            ? `4 số cuối điện thoại chưa đúng (còn ${updated.remainingAttempts} lần thử).`
            : `Nhập sai quá nhiều lần. Vui lòng thử lại sau ${updated.retryAfterSeconds} giây.`,
      },
      { status: 401 },
    );
  }

  await resetDbRateLimit(db, limitKey);
  const existingVerified = request.cookies.get(ORDER_VERIFIED_COOKIE)?.value;
  const nextCookie = appendVerifiedOrderCookie(existingVerified, orderRow.id);

  const response = NextResponse.json({ ok: true });
  response.cookies.set(ORDER_VERIFIED_COOKIE, nextCookie, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isHttpsRequest(request),
    maxAge: CUSTOMER_COOKIE_MAX_AGE_SECONDS,
  });
  return response;
}
