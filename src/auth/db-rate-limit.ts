import { eq } from "drizzle-orm";
import type { AppDatabase } from "@/db/bootstrap";
import { rateLimitBuckets } from "@/db/schema";
import type { RateLimitCheck } from "./rate-limit";

function buildCheckResult(
  recent: number[],
  maxAttempts: number,
  windowMs: number,
  nowMs: number,
): RateLimitCheck {
  if (recent.length < maxAttempts) {
    return {
      allowed: true,
      remainingAttempts: maxAttempts - recent.length,
      retryAfterSeconds: 0,
    };
  }

  const oldestTs = recent[0];
  const retryAfterMs = Math.max(0, oldestTs + windowMs - nowMs);
  return {
    allowed: false,
    remainingAttempts: 0,
    retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
  };
}

export async function checkDbRateLimit(
  db: AppDatabase,
  bucketKey: string,
  maxAttempts: number,
  windowMs: number,
  nowMs: number = Date.now(),
): Promise<RateLimitCheck> {
  const cutoff = nowMs - windowMs;
  const [row] = await db
    .select()
    .from(rateLimitBuckets)
    .where(eq(rateLimitBuckets.bucketKey, bucketKey))
    .limit(1);

  if (!row) {
    return {
      allowed: true,
      remainingAttempts: maxAttempts,
      retryAfterSeconds: 0,
    };
  }

  const recent = row.hitTimestampsMs.filter((ts) => ts > cutoff);
  if (recent.length === 0) {
    await db
      .delete(rateLimitBuckets)
      .where(eq(rateLimitBuckets.bucketKey, bucketKey));
    return {
      allowed: true,
      remainingAttempts: maxAttempts,
      retryAfterSeconds: 0,
    };
  }

  return buildCheckResult(recent, maxAttempts, windowMs, nowMs);
}

export async function recordDbRateLimitFailure(
  db: AppDatabase,
  bucketKey: string,
  maxAttempts: number,
  windowMs: number,
  nowMs: number = Date.now(),
): Promise<RateLimitCheck> {
  const cutoff = nowMs - windowMs;
  const expiresAt = new Date(nowMs + windowMs);

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(rateLimitBuckets)
      .where(eq(rateLimitBuckets.bucketKey, bucketKey))
      .limit(1);

    const recent = row ? row.hitTimestampsMs.filter((ts) => ts > cutoff) : [];
    recent.push(nowMs);

    await tx
      .insert(rateLimitBuckets)
      .values({
        bucketKey,
        hitTimestampsMs: recent,
        expiresAt,
      })
      .onConflictDoUpdate({
        target: rateLimitBuckets.bucketKey,
        set: {
          hitTimestampsMs: recent,
          expiresAt,
        },
      });

    return buildCheckResult(recent, maxAttempts, windowMs, nowMs);
  });
}

export async function resetDbRateLimit(
  db: AppDatabase,
  bucketKey: string,
): Promise<void> {
  await db
    .delete(rateLimitBuckets)
    .where(eq(rateLimitBuckets.bucketKey, bucketKey));
}

export async function consumeDbRateLimit(
  db: AppDatabase,
  bucketKey: string,
  maxRequests: number,
  windowMs: number,
  nowMs: number = Date.now(),
): Promise<RateLimitCheck> {
  const cutoff = nowMs - windowMs;
  const expiresAt = new Date(nowMs + windowMs);

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(rateLimitBuckets)
      .where(eq(rateLimitBuckets.bucketKey, bucketKey))
      .limit(1);

    const recent = row ? row.hitTimestampsMs.filter((ts) => ts > cutoff) : [];
    if (recent.length >= maxRequests) {
      return buildCheckResult(recent, maxRequests, windowMs, nowMs);
    }

    recent.push(nowMs);
    await tx
      .insert(rateLimitBuckets)
      .values({
        bucketKey,
        hitTimestampsMs: recent,
        expiresAt,
      })
      .onConflictDoUpdate({
        target: rateLimitBuckets.bucketKey,
        set: {
          hitTimestampsMs: recent,
          expiresAt,
        },
      });

    return {
      allowed: true,
      remainingAttempts: maxRequests - recent.length,
      retryAfterSeconds: 0,
    };
  });
}
