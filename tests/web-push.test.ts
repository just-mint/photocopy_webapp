import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it } from "vitest";
import { createInMemoryTestDb } from "@/db";
import { pushSubscriptions } from "@/db/schema";
import { applyOperatorOrderAction } from "@/server/counter";
import { createOrder } from "@/server/orders";
import {
  buildVapidAuthorizationHeader,
  encryptWebPushPayload,
  generateVapidKeys,
  isAllowedPushEndpoint,
  notifyCounterNewOrder,
  notifyCustomerOrderUpdate,
  upsertPushSubscription,
  validateSubscriptionKeys,
} from "@/server/web-push";
import { LocalFileStorage } from "@/storage";

function decryptTestAes128Gcm(
  encrypted: Buffer,
  uaPrivateEcdh: crypto.ECDH,
  authSecret: Buffer,
): string {
  const salt = encrypted.subarray(0, 16);
  const keyLen = encrypted.readUInt8(20);
  const asPublic = encrypted.subarray(21, 21 + keyLen);
  const bodyAndTag = encrypted.subarray(21 + keyLen);
  const ciphertext = bodyAndTag.subarray(0, bodyAndTag.length - 16);
  const authTag = bodyAndTag.subarray(bodyAndTag.length - 16);

  const uaPublic = uaPrivateEcdh.getPublicKey();
  const sharedSecret = uaPrivateEcdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "ascii"),
    uaPublic,
    asPublic,
  ]);
  const ikm = Buffer.from(
    crypto.hkdfSync("sha256", sharedSecret, authSecret, keyInfo, 32),
  );
  const cek = Buffer.from(
    crypto.hkdfSync(
      "sha256",
      ikm,
      salt,
      Buffer.from("Content-Encoding: aes128gcm\0", "ascii"),
      16,
    ),
  );
  const nonce = Buffer.from(
    crypto.hkdfSync(
      "sha256",
      ikm,
      salt,
      Buffer.from("Content-Encoding: nonce\0", "ascii"),
      12,
    ),
  );

  const decipher = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(authTag);
  const padded = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  // Trailing 0x02 delimiter from RFC 8291
  return padded.subarray(0, padded.length - 1).toString("utf8");
}

function makeBrowserSubscription(endpoint = "https://fcm.googleapis.com/fcm/send/test-1") {
  const ecdh = crypto.createECDH("prime256v1");
  const pub = ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return {
    ecdh,
    auth,
    endpoint,
    p256dh: pub.toString("base64url"),
    authB64: auth.toString("base64url"),
  };
}

describe("Web Push RFC 8291/8292 crypto & endpoint guard", () => {
  it("generates valid P-256 VAPID keys and verifiable ES256 Authorization headers", () => {
    const keys = generateVapidKeys();
    expect(keys.publicKey.length).toBe(87);
    expect(keys.privateKey.length).toBe(43);

    const header = buildVapidAuthorizationHeader(
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      keys,
      "mailto:test@photocopy115.vn",
      1_700_000_000,
    );
    expect(header.startsWith("vapid t=")).toBe(true);
    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(match).not.toBeNull();

    const jwt = match![1];
    const [hB64, pB64, sigB64] = jwt.split(".");
    const payloadJson = JSON.parse(
      Buffer.from(pB64, "base64url").toString("utf8"),
    ) as { aud: string; sub: string; exp: number };
    expect(payloadJson.aud).toBe("https://updates.push.services.mozilla.com");
    expect(payloadJson.sub).toBe("mailto:test@photocopy115.vn");
    expect(payloadJson.exp).toBe(1_700_000_000 + 12 * 3600);

    const pubBuf = Buffer.from(keys.publicKey, "base64url");
    const pubKeyObj = crypto.createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: pubBuf.subarray(1, 33).toString("base64url"),
        y: pubBuf.subarray(33, 65).toString("base64url"),
      },
      format: "jwk",
    });

    const verified = crypto.verify(
      "sha256",
      Buffer.from(`${hB64}.${pB64}`, "ascii"),
      { key: pubKeyObj, dsaEncoding: "ieee-p1363" },
      Buffer.from(sigB64, "base64url"),
    );
    expect(verified).toBe(true);
  });

  it("encrypts payloads with aes128gcm so the subscribing browser can decrypt cleanly", () => {
    const sub = makeBrowserSubscription();
    expect(validateSubscriptionKeys(sub.p256dh, sub.authB64)).toBe(true);
    expect(validateSubscriptionKeys("short", "tiny")).toBe(false);

    const message = JSON.stringify({
      title: "Đơn #A01 đã in xong!",
      body: "Mời bạn ghé quầy Photocopy 115 nhận tài liệu.",
    });
    const encrypted = encryptWebPushPayload(message, {
      p256dh: sub.p256dh,
      auth: sub.authB64,
    });

    const decrypted = decryptTestAes128Gcm(encrypted, sub.ecdh, sub.auth);
    expect(JSON.parse(decrypted)).toEqual(JSON.parse(message));
  });

  it("blocks private/non-HTTPS endpoints against SSRF and permits valid HTTPS push URLs", () => {
    expect(
      isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc123"),
    ).toBe(true);
    expect(
      isAllowedPushEndpoint("https://wns2-bl2p.notify.windows.com/w/?token=xyz"),
    ).toBe(true);

    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/send")).toBe(false);
    expect(isAllowedPushEndpoint("https://localhost/push")).toBe(false);
    expect(isAllowedPushEndpoint("https://127.0.0.1/push")).toBe(false);
    expect(isAllowedPushEndpoint("https://169.254.169.254/latest")).toBe(false);
    expect(isAllowedPushEndpoint("https://[::1]/push")).toBe(false);
    expect(isAllowedPushEndpoint("not-a-url")).toBe(false);
  });
});

describe("Two-way Web Push dispatch & stale subscription cleanup", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.map((d) => fs.rm(d, { recursive: true, force: true })),
    );
    tempDirs.length = 0;
  });

  it("notifies counter on new orders, notifies customers on mark_ready (deduplicated), and prunes 410 endpoints", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photocopy-push-"));
    tempDirs.push(dir);
    const storage = new LocalFileStorage(dir);
    const { db, client } = await createInMemoryTestDb();

    try {
      const pdfDoc = await PDFDocument.create();
      pdfDoc.addPage([595, 842]);
      const pdfBytes = await pdfDoc.save();
      const pdfKey = "uploads/2026-12-13/sample.pdf";
      await storage.putObject(pdfKey, pdfBytes, "application/pdf");

      const created = await createOrder(
        { db, storage },
        {
          customerName: "Minh",
          customerPhone: "0901234567",
          orderChannel: "direct",
          jobs: [
            {
              jobKind: "pdf",
              storageKeys: [pdfKey],
              originalFilenames: ["sample.pdf"],
              totalSizeBytes: pdfBytes.byteLength,
              detectedPages: 1,
              copies: 1,
              colorMode: "bw",
              sides: "simplex",
              paperSize: "A4",
              coverType: "none",
              pageRange: "all",
              pagesPerSide: 1,
              finishing: "none",
            },
          ],
        },
      );

      const counterSub = makeBrowserSubscription(
        "https://fcm.googleapis.com/fcm/send/counter-1",
      );
      const deadCounterSub = makeBrowserSubscription(
        "https://fcm.googleapis.com/fcm/send/counter-gone",
      );
      await upsertPushSubscription(db, {
        endpoint: counterSub.endpoint,
        p256dh: counterSub.p256dh,
        auth: counterSub.authB64,
        targetKey: "counter",
        role: "counter",
      });
      await upsertPushSubscription(db, {
        endpoint: deadCounterSub.endpoint,
        p256dh: deadCounterSub.p256dh,
        auth: deadCounterSub.authB64,
        targetKey: "counter",
        role: "counter",
      });

      const deliveries: Array<{ url: string; body: Buffer }> = [];
      const mockFetch: typeof fetch = async (input, init) => {
        const url = String(input);
        const raw = Buffer.from(init?.body as Uint8Array);
        deliveries.push({ url, body: raw });
        if (url.endsWith("counter-gone")) {
          return new Response(null, { status: 410 });
        }
        return new Response(null, { status: 201 });
      };

      const counterSent = await notifyCounterNewOrder(db, created, {
        fetchImpl: mockFetch,
      });
      expect(counterSent).toBe(1);
      expect(deliveries).toHaveLength(2);

      // Verify dead 410 subscription was removed from DB
      const remainingCounterSubs = await db
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.role, "counter"));
      expect(remainingCounterSubs).toHaveLength(1);
      expect(remainingCounterSubs[0].endpoint).toBe(counterSub.endpoint);

      const activePayload = JSON.parse(
        decryptTestAes128Gcm(
          deliveries.find((d) => d.url === counterSub.endpoint)!.body,
          counterSub.ecdh,
          counterSub.auth,
        ),
      ) as { title: string; url: string; playChime?: boolean };
      expect(activePayload.title).toContain(created.order.pickupCode);
      expect(activePayload.url).toBe("/counter");
      expect(activePayload.playChime).toBe(true);

      // Customer subscribes on order
      const custSub = makeBrowserSubscription(
        "https://fcm.googleapis.com/fcm/send/customer-1",
      );
      await upsertPushSubscription(db, {
        endpoint: custSub.endpoint,
        p256dh: custSub.p256dh,
        auth: custSub.authB64,
        targetKey: `order:${created.order.id}`,
        role: "customer",
        orderId: created.order.id,
      });

      const readyAction = await applyOperatorOrderAction(db, created.order.id, {
        action: "mark_ready",
      });
      expect(readyAction.ok).toBe(true);
      if (!readyAction.ok) return;

      deliveries.length = 0;
      const customerSent = await notifyCustomerOrderUpdate(
        db,
        readyAction.previousOrder,
        readyAction.order,
        readyAction.appliedAction,
        { fetchImpl: mockFetch },
      );
      expect(customerSent).toBe(1);
      expect(deliveries).toHaveLength(1);

      const custPayload = JSON.parse(
        decryptTestAes128Gcm(deliveries[0].body, custSub.ecdh, custSub.auth),
      ) as { title: string; url: string };
      expect(custPayload.title).toContain("đã in xong");
      expect(custPayload.url).toBe(`/orders/${created.order.id}`);
    } finally {
      await client.close();
    }
  });
});
