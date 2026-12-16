import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { consumeDbRateLimit } from "@/auth/db-rate-limit";
import { getClientIp } from "@/auth/http";
import { getReadyDb } from "@/db";
import { orderFeedback, orders } from "@/db/schema";
import { hasCustomerOrderAccess } from "@/server/order-auth";

type Context = { params: Promise<{ id: string }> };

const feedbackInputSchema = z.object({
  stars: z
    .number({ invalid_type_error: "Vui lòng chọn số sao từ 1 đến 5." })
    .int("Số sao phải là số nguyên.")
    .min(1, "Vui lòng chọn tối thiểu 1 sao.")
    .max(5, "Số sao tối đa là 5."),
  comment: z
    .string()
    .trim()
    .max(500, "Góp ý tối đa 500 ký tự.")
    .default(""),
});

async function eligible(request: NextRequest, context: Context) {
  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) return null;
  const { db } = await getReadyDb();
  const [order] = await db
    .select({
      status: orders.status,
      token: orders.accessTokenHash,
      account: orders.customerAccountId,
    })
    .from(orders)
    .where(eq(orders.id, id));
  if (
    order?.status !== "picked_up" ||
    !(await hasCustomerOrderAccess(
      request.cookies,
      id,
      order.token,
      order.account,
    ))
  ) {
    return null;
  }
  return { db, id };
}

export async function GET(request: NextRequest, context: Context) {
  const access = await eligible(request, context);
  if (!access) {
    return NextResponse.json(
      { error: "Chỉ khách hàng của đơn đã giao mới có thể đánh giá." },
      { status: 403 },
    );
  }
  const [existing] = await access.db
    .select({ id: orderFeedback.orderId })
    .from(orderFeedback)
    .where(eq(orderFeedback.orderId, access.id));
  return NextResponse.json(
    { submitted: Boolean(existing) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest, context: Context) {
  const access = await eligible(request, context);
  if (!access) {
    return NextResponse.json(
      { error: "Chỉ khách hàng của đơn đã giao mới có thể đánh giá." },
      { status: 403 },
    );
  }

  const ip = getClientIp(request);
  const rate = await consumeDbRateLimit(
    access.db,
    `feedback-ip:${ip}`,
    20,
    10 * 60 * 1000,
  );
  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: `Bạn gửi đánh giá quá nhanh. Vui lòng thử lại sau ${rate.retryAfterSeconds} giây.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      },
    );
  }

  const parsed = feedbackInputSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu đánh giá chưa hợp lệ." },
      { status: 400 },
    );
  }

  const [created] = await access.db
    .insert(orderFeedback)
    .values({ orderId: access.id, ...parsed.data })
    .onConflictDoNothing()
    .returning({ id: orderFeedback.orderId });

  if (!created) {
    return NextResponse.json(
      { error: "Đơn hàng này đã được đánh giá trước đó." },
      { status: 409 },
    );
  }
  return NextResponse.json({ ok: true }, { status: 201 });
}
