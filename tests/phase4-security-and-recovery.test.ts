import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkDbRateLimit,
  consumeDbRateLimit,
  recordDbRateLimitFailure,
  resetDbRateLimit,
} from "@/auth/db-rate-limit";
import { createInMemoryTestDb } from "@/db";
import { passwordResetOtps, rateLimitBuckets } from "@/db/schema";
import { runCleanup } from "@/server/cleanup";
import {
  authenticateCustomerAccount,
  burnPasswordResetOtp,
  createPasswordResetOtpForIdentifier,
  registerCustomerAccount,
  resetCustomerPasswordWithOtp,
  updateCustomerAccountSecurity,
} from "@/server/customer-auth";
import {
  maskEmailAddress,
  sendGmailOtpEmail,
} from "@/server/gmail-smtp";
import { verifyTurnstileToken } from "@/server/turnstile";
import { LocalFileStorage } from "@/storage";

describe("Postgres Rate Limiting & Cleanup", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
    tempDirs.length = 0;
  });

  it("enforces failure lockout, sliding window, quota consumption, and cleanup expiry", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photocopy-rl-"));
    tempDirs.push(dir);
    const storage = new LocalFileStorage(dir);
    const { db, client } = await createInMemoryTestDb();

    try {
      let nowMs = 1_700_000_000_000;
      const windowMs = 15 * 60 * 1000;
      const key = "pin:counter:10.0.0.5";

      expect((await checkDbRateLimit(db, key, 5, windowMs, nowMs)).allowed).toBe(
        true,
      );
      for (let i = 0; i < 5; i++) {
        await recordDbRateLimitFailure(db, key, 5, windowMs, nowMs + i * 1000);
      }

      const locked = await checkDbRateLimit(db, key, 5, windowMs, nowMs + 6000);
      expect(locked.allowed).toBe(false);
      expect(locked.remainingAttempts).toBe(0);

      // Reset clears immediately
      await resetDbRateLimit(db, key);
      expect((await checkDbRateLimit(db, key, 5, windowMs, nowMs + 7000)).allowed).toBe(
        true,
      );

      // Consume limit (e.g. 5 orders/10m per phone)
      for (let i = 0; i < 5; i++) {
        const res = await consumeDbRateLimit(
          db,
          "order-phone:0901234567",
          5,
          10 * 60 * 1000,
          nowMs + i * 1000,
        );
        expect(res.allowed).toBe(true);
      }
      const sixth = await consumeDbRateLimit(
        db,
        "order-phone:0901234567",
        5,
        10 * 60 * 1000,
        nowMs + 10_000,
      );
      expect(sixth.allowed).toBe(false);

      // Cleanup purges expired rate_limit_buckets rows
      const cleanupTime = new Date(nowMs + 20 * 60 * 1000);
      await runCleanup({ db, storage }, cleanupTime);
      const remainingBuckets = await db.select().from(rateLimitBuckets);
      expect(remainingBuckets).toHaveLength(0);
    } finally {
      await client.close();
    }
  });
});

describe("Cloudflare Turnstile & Gmail SMTP OTP", () => {
  it("verifies Turnstile tokens against siteverify and skips gracefully when unconfigured", async () => {
    const bypassed = await verifyTurnstileToken("", "1.2.3.4", {
      secretKey: "",
    });
    expect(bypassed.ok).toBe(true);

    const missingToken = await verifyTurnstileToken("", "1.2.3.4", {
      secretKey: "turnstile-secret",
    });
    expect(missingToken.ok).toBe(false);

    const okRes = await verifyTurnstileToken("tok-123", "1.2.3.4", {
      secretKey: "turnstile-secret",
      fetchImpl: async () =>
        new Response(JSON.stringify({ success: true }), { status: 200 }),
    });
    expect(okRes.ok).toBe(true);

    const failRes = await verifyTurnstileToken("bad-tok", "1.2.3.4", {
      secretKey: "turnstile-secret",
      fetchImpl: async () =>
        new Response(JSON.stringify({ success: false }), { status: 200 }),
    });
    expect(failRes.ok).toBe(false);
  });

  it("masks emails, rejects header injection, and delivers base64 UTF-8 HTML OTP over SMTP AUTH PLAIN", async () => {
    expect(maskEmailAddress("minhnguyen@gmail.com")).toBe("mi***@gmail.com");

    await expect(
      sendGmailOtpEmail(
        {
          toEmail: "victim@gmail.com\r\nBcc: attacker@evil.com",
          displayName: "Minh",
          otpCode: "123456",
        },
        {
          user: "shop115@gmail.com",
          appPassword: "abcd efgh ijkl mnop",
          smtpHost: "127.0.0.1",
          smtpPort: 1,
          usePlainTcpForTests: true,
        },
      ),
    ).rejects.toThrow();

    const receivedCommands: string[] = [];
    const receivedDataChunks: string[] = [];
    let inData = false;

    const server = net.createServer((socket) => {
      socket.on("error", () => {});
      socket.write("220 smtp.test ESMTP ready\r\n");
      let buf = "";
      socket.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        let idx = buf.indexOf("\n");
        while (idx >= 0) {
          const line = buf.slice(0, idx).replace(/\r$/, "");
          buf = buf.slice(idx + 1);

          if (inData) {
            if (line === ".") {
              inData = false;
              socket.write("250 2.0.0 OK\r\n");
            } else {
              receivedDataChunks.push(line);
            }
          } else {
            receivedCommands.push(line);
            if (line.startsWith("EHLO")) {
              socket.write("250-smtp.test\r\n250 AUTH PLAIN LOGIN\r\n");
            } else if (line.startsWith("AUTH PLAIN")) {
              socket.write("235 2.7.0 Accepted\r\n");
            } else if (line.startsWith("MAIL FROM:") || line.startsWith("RCPT TO:")) {
              socket.write("250 2.1.5 Ok\r\n");
            } else if (line === "DATA") {
              inData = true;
              socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
            } else if (line === "QUIT") {
              socket.write("221 Bye\r\n");
              socket.end();
            }
          }
          idx = buf.indexOf("\n");
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as net.AddressInfo;

    try {
      await sendGmailOtpEmail(
        {
          toEmail: "khach@gmail.com",
          displayName: "Chị Lan",
          otpCode: "839201",
          shopName: "Photocopy 115",
        },
        {
          smtpHost: "127.0.0.1",
          smtpPort: addr.port,
          usePlainTcpForTests: true,
          user: "photocopy115@gmail.com",
          appPassword: "abcd efgh ijkl mnop",
        },
      );

      expect(receivedCommands).toContain("EHLO photocopy115.local");
      const expectedAuth = Buffer.from(
        "\0photocopy115@gmail.com\0abcdefghijklmnop",
        "utf8",
      ).toString("base64");
      expect(receivedCommands).toContain(`AUTH PLAIN ${expectedAuth}`);
      expect(receivedCommands).toContain("MAIL FROM:<photocopy115@gmail.com>");
      expect(receivedCommands).toContain("RCPT TO:<khach@gmail.com>");
      expect(receivedCommands).toContain("QUIT");

      const fullRawMime = receivedDataChunks.join("\r\n");
      const [, base64Body] = fullRawMime.split("\r\n\r\n");
      const decodedHtml = Buffer.from(
        base64Body.replace(/\r\n/g, ""),
        "base64",
      ).toString("utf8");
      expect(decodedHtml).toContain("839201");
      expect(decodedHtml).toContain("Chị Lan");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("Customer OTP recovery & self-service security update", () => {
  it("issues OTP, handles wrong OTP/burn, resets password, and updates email/password cleanly", async () => {
    const { db, client } = await createInMemoryTestDb();
    try {
      const reg = await registerCustomerAccount(db, {
        displayName: "Minh",
        phone: "0905556666",
        email: "minh.test@gmail.com",
        password: "oldPassword123",
      });
      expect(reg.ok).toBe(true);
      if (!reg.ok) return;

      const baseTime = new Date("2026-12-13T05:00:00.000Z");
      const issued = await createPasswordResetOtpForIdentifier(
        db,
        "0905556666",
        baseTime,
      );
      expect(issued.ok).toBe(true);
      if (!issued.ok) return;
      expect(issued.otpCode).toMatch(/^\d{6}$/);

      // Wrong OTP fails and returns otpId for brute-force burning
      const wrong = await resetCustomerPasswordWithOtp(
        db,
        {
          identifier: "minh.test@gmail.com",
          otpCode: issued.otpCode === "000000" ? "111111" : "000000",
          newPassword: "newPassword123",
        },
        new Date(baseTime.getTime() + 60_000),
      );
      expect(wrong.ok).toBe(false);

      const reset = () => resetCustomerPasswordWithOtp(
        db,
        {
          identifier: "minh.test@gmail.com",
          otpCode: issued.otpCode,
          newPassword: "newPassword123",
        },
        new Date(baseTime.getTime() + 120_000),
      );
      const attempts = await Promise.all([reset(), reset()]);
      expect(attempts.filter((attempt) => attempt.ok)).toHaveLength(1);

      // Old password fails, new password works
      const oldLogin = await authenticateCustomerAccount(db, {
        phone: "0905556666",
        password: "oldPassword123",
      });
      expect(oldLogin.ok).toBe(false);

      const newLogin = await authenticateCustomerAccount(db, {
        phone: "0905556666",
        password: "newPassword123",
      });
      expect(newLogin.ok).toBe(true);

      // Self-service update email + password
      const updated = await updateCustomerAccountSecurity(db, reg.account.id, {
        currentPassword: "newPassword123",
        email: "minh.moi@gmail.com",
        newPassword: "finalPassword999",
      });
      expect(updated.ok).toBe(true);
      if (updated.ok) {
        expect(updated.account.email).toBe("minh.moi@gmail.com");
      }

      // Issue second OTP & test burning invalidates it even if right code submitted afterwards
      const issued2 = await createPasswordResetOtpForIdentifier(
        db,
        "minh.moi@gmail.com",
        baseTime,
      );
      expect(issued2.ok).toBe(true);
      if (!issued2.ok) return;

      const [otpRow] = await db.select().from(passwordResetOtps).limit(10);
      expect(otpRow).toBeDefined();
      const wrong2 = await resetCustomerPasswordWithOtp(
        db,
        {
          identifier: "0905556666",
          otpCode: issued2.otpCode === "000000" ? "111111" : "000000",
          newPassword: "hacked999",
        },
        new Date(baseTime.getTime() + 10_000),
      );
      expect(wrong2.ok).toBe(false);
      if (!wrong2.ok && wrong2.otpId) {
        await burnPasswordResetOtp(db, wrong2.otpId, baseTime);
      }

      const afterBurn = await resetCustomerPasswordWithOtp(
        db,
        {
          identifier: "0905556666",
          otpCode: issued2.otpCode,
          newPassword: "shouldFail999",
        },
        new Date(baseTime.getTime() + 20_000),
      );
      expect(afterBurn.ok).toBe(false);
    } finally {
      await client.close();
    }
  });
});
