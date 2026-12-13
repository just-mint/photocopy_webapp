import { NextResponse } from "next/server";
import { getReadyDb } from "@/db";
import { isOfficeConverterConfigured } from "@/server/office-converter";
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

    return NextResponse.json({
      ok: true,
      environment: isVercel ? "vercel" : "local",
      dbAdapter,
      storageAdapter,
      officeConverterConfigured: isOfficeConverterConfigured(),
      warnings,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        environment: isVercel ? "vercel" : "local",
        error:
          err instanceof Error ? err.message : "Database healthcheck failed.",
      },
      { status: 503 },
    );
  }
}
