import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it } from "vitest";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  signCustomerSessionToken,
  verifyCustomerSessionToken,
} from "@/auth/customer-session";
import { getSessionSecret } from "@/auth/token-edge";
import { createInMemoryTestDb } from "@/db";
import {
  authenticateCustomerAccount,
  getCustomerOrdersHistory,
  registerCustomerAccount,
} from "@/server/customer-auth";
import { canReadOrder, type CookieReader } from "@/server/order-auth";
import { createOrder } from "@/server/orders";
import { LocalFileStorage } from "@/storage";

async function makePdfBytes(pageCount: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([595, 842]);
  }
  return doc.save();
}

function makeCookies(entries: Record<string, string>): CookieReader {
  return {
    get(name: string) {
      const value = entries[name];
      return value === undefined ? undefined : { value };
    },
  };
}

describe("Customer accounts, session tokens & direct/remote order channels", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
    tempDirs.length = 0;
  });

  it("registers, validates duplicates/passwords, signs tokens, and authenticates customer accounts", async () => {
    const { db, client } = await createInMemoryTestDb();
    try {
      const badPass = await registerCustomerAccount(db, {
        displayName: "Lan",
        phone: "0901234567",
        email: "lan@gmail.com",
        password: "123",
      });
      expect(badPass.ok).toBe(false);

      const created = await registerCustomerAccount(db, {
        displayName: "Chị Lan",
        phone: "0901 234 567",
        email: "Lan@Gmail.com",
        password: "matkhau123",
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      expect(created.account.phone).toBe("0901234567");
      expect(created.account.email).toBe("lan@gmail.com");

      const dup = await registerCustomerAccount(db, {
        displayName: "Lan 2",
        phone: "0901234567",
        email: "lan2@gmail.com",
        password: "matkhau456",
      });
      expect(dup.ok).toBe(false);
      if (!dup.ok) {
        expect(dup.status).toBe(409);
      }

      const dupEmail = await registerCustomerAccount(db, {
        displayName: "Lan Khác",
        phone: "0909999999",
        email: "lan@gmail.com",
        password: "matkhau456",
      });
      expect(dupEmail.ok).toBe(false);
      if (!dupEmail.ok) {
        expect(dupEmail.status).toBe(409);
      }

      const wrongPass = await authenticateCustomerAccount(db, {
        phone: "0901234567",
        password: "wrong",
      });
      expect(wrongPass.ok).toBe(false);

      const okLogin = await authenticateCustomerAccount(db, {
        phone: "0901234567",
        password: "matkhau123",
      });
      expect(okLogin.ok).toBe(true);

      const token = await signCustomerSessionToken(
        created.account.id,
        "test-secret-key",
        1_700_000_000_000,
        3600,
      );
      const valid = await verifyCustomerSessionToken(
        token,
        "test-secret-key",
        1_700_000_100_000,
      );
      expect(valid).toMatchObject({ valid: true, accountId: created.account.id });

      const expired = await verifyCustomerSessionToken(
        token,
        "test-secret-key",
        1_700_005_000_000,
      );
      expect(expired.valid).toBe(false);
    } finally {
      await client.close();
    }
  });

  it("enforces direct (no deposit hold) vs remote (deposit hold + account history + cross-device auth)", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photocopy-channels-"));
    tempDirs.push(dir);
    const storage = new LocalFileStorage(dir);
    const { db, client } = await createInMemoryTestDb();

    try {
      const reg1 = await registerCustomerAccount(db, {
        displayName: "Minh Nhà",
        phone: "0912345678",
        email: "minh@gmail.com",
        password: "password123",
      });
      const reg2 = await registerCustomerAccount(db, {
        displayName: "Người Lạ",
        phone: "0988776655",
        email: "nguoila@gmail.com",
        password: "password123",
      });
      expect(reg1.ok && reg2.ok).toBe(true);
      if (!reg1.ok || !reg2.ok) return;

      const bigPdf = await makePdfBytes(100);
      const key1 = "uploads/2026-12-12/direct-big.pdf";
      const key2 = "uploads/2026-12-12/remote-big.pdf";
      await storage.putObject(key1, bigPdf, "application/pdf");
      await storage.putObject(key2, bigPdf, "application/pdf");

      // Direct channel >= 50k skips deposit hold
      const directOrder = await createOrder(
        { db, storage },
        {
          customerName: "Minh Quầy",
          customerPhone: "0912345678",
          orderChannel: "direct",
          jobs: [
            {
              jobKind: "pdf",
              storageKeys: [key1],
              originalFilenames: ["direct-big.pdf"],
              totalSizeBytes: bigPdf.byteLength,
              copies: 2,
              colorMode: "bw",
              sides: "duplex",
              paperSize: "A4",
              coverType: "none",
              pageRange: "all",
              pagesPerSide: 1,
              finishing: "spiral_bind",
            },
          ],
        },
      );
      expect(directOrder.order.orderChannel).toBe("direct");
      expect(directOrder.order.status).toBe("queued");
      expect(directOrder.quote.requiresDeposit).toBe(false);

      // Remote channel >= 50k enters awaiting_deposit and links customerAccountId
      const remoteOrder = await createOrder(
        { db, storage },
        {
          customerName: reg1.account.displayName,
          customerPhone: reg1.account.phone,
          orderChannel: "remote",
          jobs: [
            {
              jobKind: "pdf",
              storageKeys: [key2],
              originalFilenames: ["remote-big.pdf"],
              totalSizeBytes: bigPdf.byteLength,
              copies: 2,
              colorMode: "bw",
              sides: "duplex",
              paperSize: "A4",
              coverType: "none",
              pageRange: "all",
              pagesPerSide: 1,
              finishing: "spiral_bind",
            },
          ],
        },
        { customerAccountId: reg1.account.id },
      );
      expect(remoteOrder.order.orderChannel).toBe("remote");
      expect(remoteOrder.order.status).toBe("awaiting_deposit");
      expect(remoteOrder.quote.requiresDeposit).toBe(true);
      expect(remoteOrder.order.customerAccountId).toBe(reg1.account.id);

      const history = await getCustomerOrdersHistory(db, reg1.account.id);
      expect(history).toHaveLength(1);
      expect(history[0].id).toBe(remoteOrder.order.id);

      // Cross-device reading with customer_session cookie
      const secret = getSessionSecret();
      const ownerToken = await signCustomerSessionToken(reg1.account.id, secret);
      const otherToken = await signCustomerSessionToken(reg2.account.id, secret);

      const allowed = await canReadOrder(
        makeCookies({ [CUSTOMER_SESSION_COOKIE_NAME]: ownerToken }),
        remoteOrder.order.id,
        remoteOrder.order.accessTokenHash,
        remoteOrder.order.customerAccountId,
      );
      expect(allowed).toBe(true);

      const denied = await canReadOrder(
        makeCookies({ [CUSTOMER_SESSION_COOKIE_NAME]: otherToken }),
        remoteOrder.order.id,
        remoteOrder.order.accessTokenHash,
        remoteOrder.order.customerAccountId,
      );
      expect(denied).toBe(false);
    } finally {
      await client.close();
    }
  });
});
