import crypto from "node:crypto";
import { getSessionSecret } from "@/auth/token-edge";

export const CUSTOMER_ORDERS_COOKIE = "customer_orders";
export const ORDER_VERIFIED_COOKIE = "order_verified";
export const CUSTOMER_COOKIE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 days
const MAX_COOKIE_ENTRIES = 15;

export function generateOrderAccessToken(): {
  rawToken: string;
  tokenHash: string;
} {
  const rawToken = crypto.randomBytes(24).toString("hex");
  return {
    rawToken,
    tokenHash: hashOrderAccessToken(rawToken),
  };
}

export function hashOrderAccessToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function matchesOrderAccessToken(
  rawToken: string | undefined,
  storedHash: string,
): boolean {
  if (!rawToken || !storedHash) {
    return false;
  }
  const actualBuf = Buffer.from(hashOrderAccessToken(rawToken), "utf8");
  const expectedBuf = Buffer.from(storedHash, "utf8");
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function parseCustomerOrdersCookie(
  cookieValue: string | undefined,
): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieValue) {
    return map;
  }
  for (const entry of cookieValue.split(",")) {
    const colon = entry.indexOf(":");
    if (colon <= 0) continue;
    const orderId = entry.slice(0, colon).trim();
    const token = entry.slice(colon + 1).trim();
    if (orderId && token) {
      map.set(orderId, token);
    }
  }
  return map;
}

export function appendCustomerOrderCookie(
  existingCookie: string | undefined,
  orderId: string,
  rawToken: string,
): string {
  const entries = Array.from(parseCustomerOrdersCookie(existingCookie).entries()).filter(
    ([id]) => id !== orderId,
  );
  const updated = [[orderId, rawToken], ...entries].slice(0, MAX_COOKIE_ENTRIES);
  return updated.map(([id, tok]) => `${id}:${tok}`).join(",");
}

export function signVerifiedOrderEntry(
  orderId: string,
  maxAgeSeconds: number = CUSTOMER_COOKIE_MAX_AGE_SECONDS,
  nowMs: number = Date.now(),
): string {
  const exp = Math.floor(nowMs / 1000) + maxAgeSeconds;
  const payload = `${orderId}.${exp}`;
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("hex");
  return `${payload}.${sig}`;
}

export function parseVerifiedOrdersCookie(
  cookieValue: string | undefined,
  nowMs: number = Date.now(),
): Set<string> {
  const verified = new Set<string>();
  if (!cookieValue) {
    return verified;
  }
  const nowSeconds = Math.floor(nowMs / 1000);
  const secret = getSessionSecret();

  for (const item of cookieValue.split(",")) {
    const parts = item.split(".");
    if (parts.length !== 3) continue;
    const [orderId, expStr, sig] = parts;
    const exp = Number(expStr);
    if (!orderId || !Number.isInteger(exp) || exp <= nowSeconds || !sig) {
      continue;
    }
    const expected = crypto
      .createHmac("sha256", secret)
      .update(`${orderId}.${exp}`)
      .digest("hex");
    const expectedBuf = Buffer.from(expected, "utf8");
    const actualBuf = Buffer.from(sig, "utf8");
    if (
      expectedBuf.length === actualBuf.length &&
      crypto.timingSafeEqual(expectedBuf, actualBuf)
    ) {
      verified.add(orderId);
    }
  }
  return verified;
}

export function appendVerifiedOrderCookie(
  existingCookie: string | undefined,
  orderId: string,
): string {
  const current = (existingCookie ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith(`${orderId}.`));
  const nextEntry = signVerifiedOrderEntry(orderId);
  return [nextEntry, ...current].slice(0, MAX_COOKIE_ENTRIES).join(",");
}

export function maskCustomerName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) {
    return "Khách";
  }
  if (trimmed.length <= 12) {
    return trimmed;
  }
  return `${trimmed.slice(0, 11)}…`;
}

export function maskPhoneLast3(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  const tail = digits.slice(-3).padStart(3, "*");
  return `***${tail}`;
}

export function timingSafeEqualAscii(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}
