import { describe, expect, it } from "vitest";
import { hashPin, verifyPin } from "@/auth/pin";
import { PinRateLimiter } from "@/auth/rate-limit";
import { signSessionToken, verifySessionToken } from "@/auth/token-edge";

describe("PIN hashing", () => {
  it("verifies matching PIN and rejects mismatches", () => {
    const hash = hashPin("1234");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(verifyPin("1234", hash)).toBe(true);
    expect(verifyPin("1235", hash)).toBe(false);
    expect(verifyPin("", hash)).toBe(false);
    expect(verifyPin("1234", "invalid")).toBe(false);
  });
});

describe("Session tokens", () => {
  const secret = "test-secret-for-unit-tests";

  it("accepts valid token and rejects wrong role, tampering, or expiry", async () => {
    const now = 1_700_000_000_000;
    const token = await signSessionToken("counter", 300, secret, now);

    const ok = await verifySessionToken(token, "counter", secret, now + 100_000);
    expect(ok.valid).toBe(true);
    expect(ok.role).toBe("counter");

    const wrongRole = await verifySessionToken(token, "owner", secret, now + 1000);
    expect(wrongRole.valid).toBe(false);

    const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;
    expect((await verifySessionToken(tampered, "counter", secret, now)).valid).toBe(
      false,
    );

    const expired = await verifySessionToken(
      token,
      "counter",
      secret,
      now + 301_000,
    );
    expect(expired.valid).toBe(false);
  });
});

describe("PinRateLimiter", () => {
  it("allows 5 failures, blocks the 6th, resets after window and on success", () => {
    let clock = 1_000_000;
    const limiter = new PinRateLimiter(5, 15 * 60 * 1000, () => clock);
    const key = "counter:1.2.3.4";

    for (let i = 0; i < 5; i++) {
      expect(limiter.check(key).allowed).toBe(true);
      limiter.recordFailure(key);
    }

    const blocked = limiter.check(key);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remainingAttempts).toBe(0);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    // Advances past 15-minute window
    clock += 15 * 60 * 1000 + 1;
    expect(limiter.check(key).allowed).toBe(true);

    limiter.recordFailure(key);
    limiter.reset(key);
    expect(limiter.check(key).remainingAttempts).toBe(5);
  });
});
