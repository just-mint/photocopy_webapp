import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { consumeDbRateLimit } from "@/auth/db-rate-limit";
import { getClientIp } from "@/auth/http";
import { getReadyDb } from "@/db";
import { shopSettings } from "@/db/schema";
import {
  createPasswordResetOtpForIdentifier,
  normalizeRecoveryIdentifier,
} from "@/server/customer-auth";
import {
  isGmailSmtpConfigured,
  maskEmailAddress,
  sendGmailOtpEmail,
} from "@/server/gmail-smtp";
import { verifyTurnstileToken } from "@/server/turnstile";

const forgotSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1, "Vui lòng nhập Số điện thoại hoặc Email đã đăng ký.")
    .max(160),
  captchaToken: z.string().optional(),
});

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu không hợp lệ." },
      { status: 400 },
    );
  }

  const parsed = forgotSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Vui lòng nhập Số điện thoại hoặc Email đã đăng ký.",
      },
      { status: 400 },
    );
  }

  const ip = getClientIp(request);
  const captchaCheck = await verifyTurnstileToken(parsed.data.captchaToken, ip);
  if (!captchaCheck.ok) {
    return NextResponse.json({ error: captchaCheck.error }, { status: 400 });
  }

  if (!isGmailSmtpConfigured()) {
    return NextResponse.json(
      {
        error:
          "Hệ thống chưa cấu hình Gmail SMTP (GMAIL_USER, GMAIL_APP_PASSWORD) để gửi mã OTP. Vui lòng liên hệ quầy Photocopy 115.",
      },
      { status: 503 },
    );
  }

  const { db } = await getReadyDb();
  const ipLimit = await consumeDbRateLimit(
    db,
    `forgot-ip:${ip}`,
    6,
    15 * 60 * 1000,
  );
  if (!ipLimit.allowed) {
    return NextResponse.json(
      {
        error: `Bạn gửi yêu cầu quá nhanh. Vui lòng thử lại sau ${ipLimit.retryAfterSeconds} giây.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(ipLimit.retryAfterSeconds) },
      },
    );
  }

  const normId = normalizeRecoveryIdentifier(parsed.data.identifier);
  if (normId) {
    const idLimit = await consumeDbRateLimit(
      db,
      `forgot-id:${normId}`,
      3,
      15 * 60 * 1000,
    );
    if (!idLimit.allowed) {
      return NextResponse.json(
        {
          error: `Đã gửi tối đa 3 mã OTP cho tài khoản này trong 15 phút. Vui lòng kiểm tra hộp thư (kể cả Spam) hoặc đợi ${idLimit.retryAfterSeconds} giây.`,
        },
        {
          status: 429,
          headers: { "Retry-After": String(idLimit.retryAfterSeconds) },
        },
      );
    }
  }

  const otpRes = await createPasswordResetOtpForIdentifier(
    db,
    parsed.data.identifier,
  );
  if (!otpRes.ok) {
    return NextResponse.json({ error: otpRes.error }, { status: otpRes.status });
  }

  const [settings] = await db
    .select({ shopName: shopSettings.shopName })
    .from(shopSettings)
    .where(eq(shopSettings.id, 1))
    .limit(1);

  try {
    await sendGmailOtpEmail({
      toEmail: otpRes.account.email!,
      displayName: otpRes.account.displayName,
      otpCode: otpRes.otpCode,
      shopName: settings?.shopName ?? "Photocopy 115",
    });
  } catch {
    return NextResponse.json(
      {
        error:
          "Không thể gửi Email OTP qua Gmail lúc này. Vui lòng thử lại sau hoặc báo nhân viên quầy.",
      },
      { status: 502 },
    );
  }

  return NextResponse.json({
    ok: true,
    maskedEmail: maskEmailAddress(otpRes.account.email!),
  });
}
