import crypto from "node:crypto";
import { and, eq, inArray, or } from "drizzle-orm";
import type { AppDatabase } from "@/db/bootstrap";
import {
  orders,
  pushSubscriptions,
  shopSettings,
  type PushRecipientRole,
} from "@/db/schema";
import { formatVnd } from "@/domain/pricing";
import type { OperatorOrderAction } from "@/server/counter";

export interface VapidKeyPair {
  publicKey: string;
  privateKey: string;
}

export interface WebPushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  playChime?: boolean;
  kind?: "order" | "support_chat";
  conversationId?: string;
}

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  targetKey: string;
  role: PushRecipientRole;
  orderId?: string | null;
  customerAccountId?: string | null;
}

const DEFAULT_VAPID_SUBJECT = "mailto:contact@photocopy115.vn";

export function generateVapidKeys(): VapidKeyPair {
  const { privateKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const jwk = privateKey.export({ format: "jwk" });
  if (!jwk.x || !jwk.y || !jwk.d) {
    throw new Error("Không thể khởi tạo cặp khóa VAPID P-256.");
  }

  const publicKey = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(jwk.x, "base64url"),
    Buffer.from(jwk.y, "base64url"),
  ]).toString("base64url");

  return {
    publicKey,
    privateKey: jwk.d,
  };
}

export function decodeBase64Flexible(input: string): Buffer {
  const normalized = input.trim().replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(`${normalized}${"=".repeat(padLen)}`, "base64");
}

export function validateSubscriptionKeys(
  p256dh: string,
  auth: string,
): boolean {
  try {
    const pub = decodeBase64Flexible(p256dh);
    const authBuf = decodeBase64Flexible(auth);
    return pub.length === 65 && pub[0] === 0x04 && authBuf.length >= 16;
  } catch {
    return false;
  }
}

export function isAllowedPushEndpoint(
  endpoint: string,
  options?: { allowLocalHttpForTests?: boolean },
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return false;
  }

  if (options?.allowLocalHttpForTests) {
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  }

  if (parsed.protocol !== "https:") {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return false;
  }

  // Reject IPv4 and IPv6 literals to guard against SSRF
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    return false;
  }
  if (host.startsWith("[") || host.includes(":")) {
    return false;
  }

  return true;
}

export function buildVapidAuthorizationHeader(
  endpoint: string,
  vapidKeys: VapidKeyPair,
  subject: string = process.env.VAPID_SUBJECT?.trim() || DEFAULT_VAPID_SUBJECT,
  nowSec: number = Math.floor(Date.now() / 1000),
): string {
  const url = new URL(endpoint);
  const audience = url.origin;
  const pubBuf = decodeBase64Flexible(vapidKeys.publicKey);
  if (pubBuf.length !== 65 || pubBuf[0] !== 0x04) {
    throw new Error("VAPID public key không hợp lệ.");
  }

  const x = pubBuf.subarray(1, 33).toString("base64url");
  const y = pubBuf.subarray(33, 65).toString("base64url");
  const privKey = crypto.createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x,
      y,
      d: vapidKeys.privateKey,
    },
    format: "jwk",
  });

  const headerB64 = Buffer.from(
    JSON.stringify({ typ: "JWT", alg: "ES256" }),
  ).toString("base64url");
  const payloadB64 = Buffer.from(
    JSON.stringify({
      aud: audience,
      exp: nowSec + 12 * 3600,
      sub: subject,
    }),
  ).toString("base64url");

  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto.sign("sha256", Buffer.from(signingInput, "ascii"), {
    key: privKey,
    dsaEncoding: "ieee-p1363",
  });
  const jwt = `${signingInput}.${sig.toString("base64url")}`;
  return `vapid t=${jwt}, k=${vapidKeys.publicKey}`;
}

export function encryptWebPushPayload(
  plaintext: string,
  subscriptionKeys: { p256dh: string; auth: string },
): Buffer {
  const uaPublic = decodeBase64Flexible(subscriptionKeys.p256dh);
  const authSecret = decodeBase64Flexible(subscriptionKeys.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error("Khóa p256dh của trình duyệt không hợp lệ.");
  }
  if (authSecret.length < 16) {
    throw new Error("Khóa auth của trình duyệt không hợp lệ.");
  }

  const asEcdh = crypto.createECDH("prime256v1");
  const asPublic = asEcdh.generateKeys();
  const salt = crypto.randomBytes(16);

  const sharedSecret = asEcdh.computeSecret(uaPublic);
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

  const paddedPlaintext = Buffer.concat([
    Buffer.from(plaintext, "utf8"),
    Buffer.from([0x02]),
  ]);

  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(paddedPlaintext),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  const header = Buffer.alloc(21 + asPublic.length);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  asPublic.copy(header, 21);

  return Buffer.concat([header, ciphertext]);
}

export async function getVapidKeys(db: AppDatabase): Promise<VapidKeyPair> {
  const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (envPub && envPriv) {
    return { publicKey: envPub, privateKey: envPriv };
  }

  const [row] = await db
    .select({
      vapidPublicKey: shopSettings.vapidPublicKey,
      vapidPrivateKey: shopSettings.vapidPrivateKey,
    })
    .from(shopSettings)
    .where(eq(shopSettings.id, 1))
    .limit(1);

  if (row?.vapidPublicKey && row.vapidPrivateKey) {
    return {
      publicKey: row.vapidPublicKey,
      privateKey: row.vapidPrivateKey,
    };
  }

  const generated = generateVapidKeys();
  await db
    .update(shopSettings)
    .set({
      vapidPublicKey: generated.publicKey,
      vapidPrivateKey: generated.privateKey,
      updatedAt: new Date(),
    })
    .where(eq(shopSettings.id, 1));

  return generated;
}

export async function upsertPushSubscription(
  db: AppDatabase,
  input: PushSubscriptionInput,
): Promise<void> {
  await db
    .insert(pushSubscriptions)
    .values({
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      targetKey: input.targetKey,
      role: input.role,
      orderId: input.orderId ?? null,
      customerAccountId: input.customerAccountId ?? null,
    })
    .onConflictDoUpdate({
      target: [pushSubscriptions.endpoint, pushSubscriptions.targetKey],
      set: {
        p256dh: input.p256dh,
        auth: input.auth,
        role: input.role,
        orderId: input.orderId ?? null,
        customerAccountId: input.customerAccountId ?? null,
      },
    });
}

export async function removePushSubscription(
  db: AppDatabase,
  endpoint: string,
  targetKey?: string,
): Promise<void> {
  if (targetKey) {
    await db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.endpoint, endpoint),
          eq(pushSubscriptions.targetKey, targetKey),
        ),
      );
    return;
  }
  await db
    .delete(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, endpoint));
}

export async function sendWebPushNotification(
  subscription: { endpoint: string; p256dh: string; auth: string },
  payload: WebPushPayload,
  vapidKeys: VapidKeyPair,
  options?: {
    fetchImpl?: typeof fetch;
    allowLocalHttpForTests?: boolean;
  },
): Promise<{ ok: boolean; status: number; shouldDelete: boolean }> {
  if (
    !isAllowedPushEndpoint(subscription.endpoint, {
      allowLocalHttpForTests: options?.allowLocalHttpForTests,
    })
  ) {
    return { ok: false, status: 400, shouldDelete: true };
  }

  try {
    const encrypted = encryptWebPushPayload(JSON.stringify(payload), {
      p256dh: subscription.p256dh,
      auth: subscription.auth,
    });
    const authHeader = buildVapidAuthorizationHeader(
      subscription.endpoint,
      vapidKeys,
    );
    const fetchFn = options?.fetchImpl ?? fetch;

    const response = await fetchFn(subscription.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Encoding": "aes128gcm",
        TTL: "86400",
        Urgency: "high",
        Authorization: authHeader,
      },
      body: new Uint8Array(encrypted),
      signal: AbortSignal.timeout(3500),
    });

    const shouldDelete = response.status === 404 || response.status === 410;
    return {
      ok: response.ok,
      status: response.status,
      shouldDelete,
    };
  } catch {
    return { ok: false, status: 0, shouldDelete: false };
  }
}

async function dispatchToSubscriptions(
  db: AppDatabase,
  rows: Array<typeof pushSubscriptions.$inferSelect>,
  payload: WebPushPayload,
  options?: { fetchImpl?: typeof fetch; allowLocalHttpForTests?: boolean },
): Promise<number> {
  if (rows.length === 0) return 0;

  const uniqueByEndpoint = new Map<
    string,
    typeof pushSubscriptions.$inferSelect
  >();
  for (const row of rows) {
    if (!uniqueByEndpoint.has(row.endpoint)) {
      uniqueByEndpoint.set(row.endpoint, row);
    }
  }

  const vapidKeys = await getVapidKeys(db);
  const targets = Array.from(uniqueByEndpoint.values());
  const deadEndpoints: string[] = [];
  let sentCount = 0;

  const results = await Promise.allSettled(
    targets.map(async (sub) => {
      const res = await sendWebPushNotification(sub, payload, vapidKeys, options);
      if (res.ok) sentCount++;
      if (res.shouldDelete) deadEndpoints.push(sub.endpoint);
    }),
  );

  void results;

  if (deadEndpoints.length > 0) {
    await db
      .delete(pushSubscriptions)
      .where(inArray(pushSubscriptions.endpoint, deadEndpoints))
      .catch(() => {});
  }

  return sentCount;
}

export async function notifyCounterNewOrder(
  db: AppDatabase,
  created: {
    order: typeof orders.$inferSelect;
    printJobs: Array<unknown>;
  },
  options?: { fetchImpl?: typeof fetch; allowLocalHttpForTests?: boolean },
): Promise<number> {
  try {
    const subs = await db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.role, "counter"));

    if (subs.length === 0) return 0;

    const channelLabel =
      created.order.orderChannel === "direct" ? "Tại quầy" : "Đặt từ xa";
    const priceLabel = formatVnd(created.order.estimatedPriceVnd);
    const estSuffix = created.order.isPriceEstimate ? " (tạm tính)" : "";

    const payload: WebPushPayload = {
      title: `Đơn mới ${created.order.pickupCode} (${channelLabel})`,
      body: `${created.order.customerName} · ${created.printJobs.length} mục in · ${priceLabel}${estSuffix}`,
      url: "/counter",
      tag: `counter-new-${created.order.id}`,
      playChime: true,
    };

    return await dispatchToSubscriptions(db, subs, payload, options);
  } catch {
    return 0;
  }
}

export function buildCustomerOrderPushPayload(
  previousOrder: typeof orders.$inferSelect,
  updatedOrder: typeof orders.$inferSelect,
  action: OperatorOrderAction,
): WebPushPayload | null {
  // Display the total separately from any outstanding payment.
  const price = updatedOrder.finalPriceVnd ?? updatedOrder.estimatedPriceVnd;
  const noteTrimmed = updatedOrder.operatorNote?.trim() ?? "";
  const prevNoteTrimmed = previousOrder.operatorNote?.trim() ?? "";
  const notePart = noteTrimmed ? ` · Ghi chú quầy: ${noteTrimmed}` : "";
  const url = `/orders/${updatedOrder.id}`;
  const tag = `order-update-${updatedOrder.id}`;

  switch (action.action) {
    case "mark_ready":
      return {
        title: `Đơn ${updatedOrder.pickupCode} đã in xong!`,
        body: `Mời bạn ghé quầy Photocopy 115 đọc mã ${updatedOrder.pickupCode} nhận tài liệu (tổng giá trị ${formatVnd(price)}).${notePart}`,
        url,
        tag,
      };

    case "cancel":
      return {
        title: `Đơn ${updatedOrder.pickupCode} đã hủy`,
        body: noteTrimmed
          ? `Lý do: ${noteTrimmed}`
          : "Đơn hàng của bạn đã được hủy tại quầy.",
        url,
        tag,
      };

    case "confirm_deposit":
      return {
        title: `Đã nhận cọc đơn ${updatedOrder.pickupCode}`,
        body: `Đã xác nhận ${formatVnd(action.depositAmountVnd)}. Xem số dư trên trang đơn hàng.`,
        url,
        tag,
      };

    case "confirm_price":
      if (updatedOrder.status === "awaiting_deposit") {
        return {
          title: `Đơn ${updatedOrder.pickupCode} chờ đặt cọc`,
          body: `Số tiền xác nhận: ${formatVnd(price)}${notePart}`,
          url,
          tag,
        };
      }
      if (
        updatedOrder.finalPriceVnd !== previousOrder.finalPriceVnd ||
        noteTrimmed !== prevNoteTrimmed
      ) {
        return {
          title: `Cập nhật đơn ${updatedOrder.pickupCode}`,
          body: `Tổng tiền xác nhận: ${formatVnd(price)}${notePart}`,
          url,
          tag,
        };
      }
      return null;

    case "start_printing":
      if (noteTrimmed && noteTrimmed !== prevNoteTrimmed) {
        return {
          title: `Ghi chú từ quầy (${updatedOrder.pickupCode})`,
          body: noteTrimmed,
          url,
          tag,
        };
      }
      return null;

    case "mark_picked_up":
      return null;
  }
}

export async function notifyCustomerOrderUpdate(
  db: AppDatabase,
  previousOrder: typeof orders.$inferSelect,
  updatedOrder: typeof orders.$inferSelect,
  action: OperatorOrderAction,
  options?: { fetchImpl?: typeof fetch; allowLocalHttpForTests?: boolean },
): Promise<number> {
  try {
    const payload = buildCustomerOrderPushPayload(
      previousOrder,
      updatedOrder,
      action,
    );
    if (!payload) return 0;

    const filter = updatedOrder.customerAccountId
      ? or(
          eq(pushSubscriptions.orderId, updatedOrder.id),
          eq(
            pushSubscriptions.customerAccountId,
            updatedOrder.customerAccountId,
          ),
        )
      : eq(pushSubscriptions.orderId, updatedOrder.id);

    const subs = await db.select().from(pushSubscriptions).where(filter);
    if (subs.length === 0) return 0;

    return await dispatchToSubscriptions(db, subs, payload, options);
  } catch {
    return 0;
  }
}

export async function notifyCounterSupportMessage(
  db: AppDatabase,
  input: { conversationId: string; customerName: string },
  options?: { fetchImpl?: typeof fetch; allowLocalHttpForTests?: boolean },
): Promise<number> {
  try {
    const subs = await db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.role, "counter"));
    if (subs.length === 0) return 0;

    return await dispatchToSubscriptions(
      db,
      subs,
      {
        title: "Tin nhắn hỗ trợ mới",
        body: `${input.customerName} vừa gửi tin nhắn hỗ trợ.`,
        url: "/counter/support",
        tag: `support-chat-${input.conversationId}`,
        kind: "support_chat",
        conversationId: input.conversationId,
      },
      options,
    );
  } catch {
    return 0;
  }
}

export async function notifyCustomerSupportReply(
  db: AppDatabase,
  input: { customerAccountId: string; conversationId: string; shopName?: string },
  options?: { fetchImpl?: typeof fetch; allowLocalHttpForTests?: boolean },
): Promise<number> {
  try {
    const subs = await db
      .select()
      .from(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.role, "customer"),
          eq(pushSubscriptions.customerAccountId, input.customerAccountId),
        ),
      );
    if (subs.length === 0) return 0;

    return await dispatchToSubscriptions(
      db,
      subs,
      {
        title: `${input.shopName || "Photocopy 115"} vừa phản hồi`,
        body: "Bạn có tin nhắn mới trong khung hỗ trợ.",
        url: "/",
        tag: `support-chat-${input.conversationId}`,
        kind: "support_chat",
        conversationId: input.conversationId,
      },
      options,
    );
  } catch {
    return 0;
  }
}
