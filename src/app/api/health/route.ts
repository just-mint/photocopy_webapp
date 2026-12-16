import { recordFailure } from "@/server/monitoring";
import { NextResponse } from "next/server";
import { getReadyDb } from "@/db";
import { isGmailSmtpConfigured } from "@/server/gmail-smtp";
import { isOfficeConverterConfigured } from "@/server/office-converter";
import { isTurnstileConfigured } from "@/server/turnstile";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";

export async function GET() {
  const isVercel = process.env.VERCEL === "1";
  const warnings: string[] = [];

  try {
    const { adapter: dbAdapter } = await getReadyDb();
    const { adapter: storageAdapter } = getFileStorage();

    if (isVercel && storageAdapter !== "r2") {
      warnings.push(
        "Cloudflare R2 env vars missing; local filesystem storage on Vercel is ephemeral.",
      );
    }
    if (isVercel && !process.env.CRON_SECRET?.trim()) {
      warnings.push(
        "CRON_SECRET is unset; Vercel scheduled cleanup cron cannot authenticate.",
      );
    }

    const turnstileConfigured = isTurnstileConfigured();
    const gmailSmtpConfigured = isGmailSmtpConfigured();

    if (isVercel && !turnstileConfigured) {
      warnings.push(
        "Cloudflare Turnstile env vars missing; CAPTCHA verification on customer register & forgot-password is bypassed.",
      );
    }
    if (isVercel && !gmailSmtpConfigured) {
      warnings.push(
        "GMAIL_USER / GMAIL_APP_PASSWORD missing; customer self-service email OTP recovery is unavailable.",
      );
    }

    return NextResponse.json({
      ok: true,
      environment: isVercel ? "vercel" : "local",
      dbAdapter,
      storageAdapter,
      officeConverterConfigured: isOfficeConverterConfigured(),
      turnstileConfigured,
      gmailSmtpConfigured,
      warnings,
    });
  } catch (err) {
    recordFailure("health", err);
    return NextResponse.json(
      {
        ok: false,
        environment: isVercel ? "vercel" : "local",
        error:
          "Database healthcheck failed.",
      },
      { status: 503 },
    );
  }
}
