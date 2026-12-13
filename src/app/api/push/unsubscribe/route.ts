import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  COUNTER_COOKIE_NAME,
  getSessionSecret,
  verifySessionToken,
} from "@/auth/token-edge";
import { getReadyDb } from "@/db";
import { getCurrentCustomerAccount } from "@/server/customer-auth";
import { removePushSubscription } from "@/server/web-push";

export const dynamic = "force-dynamic";

const unsubscribeSchema = z.object({
  endpoint: z.string().trim().min(1).max(2000),
  scope: z.enum(["order", "account", "counter"]),
  orderId: z.string().uuid().optional(),
});

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu hủy thông báo không hợp lệ." },
      { status: 400 },
    );
  }

  const parsed = unsubscribeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Thông tin hủy thông báo không hợp lệ." },
      { status: 400 },
    );
  }

  const { endpoint, scope, orderId } = parsed.data;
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
        { error: "Cần đăng nhập mã PIN quầy." },
        { status: 401 },
      );
    }
    await removePushSubscription(db, endpoint, "counter");
    return NextResponse.json({ ok: true });
  }

  if (scope === "account") {
    const account = await getCurrentCustomerAccount(db, request.cookies);
    if (!account) {
      return NextResponse.json(
        { error: "Vui lòng đăng nhập tài khoản." },
        { status: 401 },
      );
    }
    await removePushSubscription(db, endpoint, `account:${account.id}`);
    return NextResponse.json({ ok: true });
  }

  if (!orderId) {
    return NextResponse.json(
      { error: "Thiếu mã đơn hàng." },
      { status: 400 },
    );
  }

  await removePushSubscription(db, endpoint, `order:${orderId}`);
  return NextResponse.json({ ok: true });
}
