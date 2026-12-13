import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  COUNTER_COOKIE_NAME,
  getSessionSecret,
  verifySessionToken,
} from "@/auth/token-edge";
import { getReadyDb } from "@/db";
import { orders } from "@/db/schema";
import { getCurrentCustomerAccount } from "@/server/customer-auth";
import { canReadOrder } from "@/server/order-auth";
import {
  isAllowedPushEndpoint,
  upsertPushSubscription,
  validateSubscriptionKeys,
} from "@/server/web-push";

export const dynamic = "force-dynamic";

const subscribeSchema = z.object({
  scope: z.enum(["order", "account", "counter"]),
  orderId: z.string().uuid().optional(),
  subscription: z.object({
    endpoint: z.string().trim().min(1).max(2000),
    keys: z.object({
      p256dh: z.string().trim().min(1).max(500),
      auth: z.string().trim().min(1).max(500),
    }),
  }),
});

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu đăng ký thông báo không hợp lệ." },
      { status: 400 },
    );
  }

  const parsed = subscribeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Thông tin đăng ký thông báo không hợp lệ." },
      { status: 400 },
    );
  }

  const { scope, orderId, subscription } = parsed.data;
  if (
    !isAllowedPushEndpoint(subscription.endpoint) ||
    !validateSubscriptionKeys(subscription.keys.p256dh, subscription.keys.auth)
  ) {
    return NextResponse.json(
      { error: "Địa chỉ hoặc khóa Web Push của trình duyệt không hợp lệ." },
      { status: 400 },
    );
  }

  const { db } = await getReadyDb();

  if (scope === "counter") {
    const counterToken = request.cookies.get(COUNTER_COOKIE_NAME)?.value;
    const auth = await verifySessionToken(
      counterToken,
      "counter",
      getSessionSecret(),
    );
    if (!auth.valid) {
      return NextResponse.json(
        { error: "Cần đăng nhập mã PIN quầy để bật thông báo máy quầy." },
        { status: 401 },
      );
    }

    await upsertPushSubscription(db, {
      endpoint: subscription.endpoint,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      targetKey: "counter",
      role: "counter",
    });

    return NextResponse.json({ ok: true });
  }

  if (scope === "account") {
    const account = await getCurrentCustomerAccount(db, request.cookies);
    if (!account) {
      return NextResponse.json(
        { error: "Vui lòng đăng nhập tài khoản để bật thông báo." },
        { status: 401 },
      );
    }

    await upsertPushSubscription(db, {
      endpoint: subscription.endpoint,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      targetKey: `account:${account.id}`,
      role: "customer",
      customerAccountId: account.id,
    });

    return NextResponse.json({ ok: true });
  }

  if (!orderId) {
    return NextResponse.json(
      { error: "Thiếu mã đơn hàng để đăng ký thông báo." },
      { status: 400 },
    );
  }

  const [orderRow] = await db
    .select({
      id: orders.id,
      accessTokenHash: orders.accessTokenHash,
      customerAccountId: orders.customerAccountId,
    })
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);

  if (!orderRow) {
    return NextResponse.json(
      { error: "Không tìm thấy đơn hàng." },
      { status: 404 },
    );
  }

  const allowed = await canReadOrder(
    request.cookies,
    orderRow.id,
    orderRow.accessTokenHash,
    orderRow.customerAccountId,
  );
  if (!allowed) {
    return NextResponse.json(
      { error: "Không có quyền đăng ký thông báo cho đơn này." },
      { status: 403 },
    );
  }

  await upsertPushSubscription(db, {
    endpoint: subscription.endpoint,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
    targetKey: `order:${orderRow.id}`,
    role: "customer",
    orderId: orderRow.id,
    customerAccountId: orderRow.customerAccountId ?? null,
  });

  if (orderRow.customerAccountId) {
    const account = await getCurrentCustomerAccount(db, request.cookies);
    if (account && account.id === orderRow.customerAccountId) {
      await upsertPushSubscription(db, {
        endpoint: subscription.endpoint,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        targetKey: `account:${account.id}`,
        role: "customer",
        customerAccountId: account.id,
      });
    }
  }

  return NextResponse.json({ ok: true });
}
