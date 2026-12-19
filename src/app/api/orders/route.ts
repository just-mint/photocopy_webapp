import { recordFailure } from "@/server/monitoring";
import { NextResponse, type NextRequest } from "next/server";
import { consumeDbRateLimit } from "@/auth/db-rate-limit";
import { getClientIp, isHttpsRequest } from "@/auth/http";
import {
  CUSTOMER_COOKIE_MAX_AGE_SECONDS,
  CUSTOMER_ORDERS_COOKIE,
  appendCustomerOrderCookie,
} from "@/auth/order-access";
import { getReadyDb } from "@/db";
import { OrderInputError } from "@/server/upload-batch";
import { sql } from "drizzle-orm";
import { ZodError } from "zod";
import { getCurrentCustomerAccount } from "@/server/customer-auth";
import { submitUploadedOrder } from "@/server/orders";
import { notifyCounterNewOrder } from "@/server/web-push";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

class OrderQuotaError extends Error {
  constructor(readonly seconds: number) {
    super("Bạn gửi quá nhiều đơn liên tiếp. Vui lòng thử lại sau ít phút.");
  }
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu đơn hàng không hợp lệ." },
      { status: 400 },
    );
  }

  try {
    const { db } = await getReadyDb();
    const { storage } = getFileStorage();
    const ip = getClientIp(request);

    const customerAccount = await getCurrentCustomerAccount(db, request.cookies);

    const requestedChannel =
      body &&
      typeof body === "object" &&
      "orderChannel" in body &&
      (body as { orderChannel?: unknown }).orderChannel === "direct"
        ? "direct"
        : "remote";

    if (requestedChannel === "remote" && !customerAccount) {
      return NextResponse.json(
        { error: "Vui lòng đăng nhập tài khoản để đặt in tại nhà." },
        { status: 401 },
      );
    }

    const created = await submitUploadedOrder(
      { db, storage }, body, customerAccount?.id ?? null,
      async (phone) => {
        const network = await consumeDbRateLimit(db, `order-ip:${ip}`, 30, 15 * 60_000);
        if (!network.allowed) throw new OrderQuotaError(network.retryAfterSeconds);
        const customer = await consumeDbRateLimit(db, `order-phone:${phone}`, 5, 10 * 60_000);
        if (!customer.allowed) throw new OrderQuotaError(customer.retryAfterSeconds);
      },
    );

    if (!created.replay) await notifyCounterNewOrder(db, created);

    const existingCookie = request.cookies.get(CUSTOMER_ORDERS_COOKIE)?.value;
    const nextCookieValue = appendCustomerOrderCookie(
      existingCookie,
      created.order.id,
      created.rawAccessToken,
    );

    const response = NextResponse.json(
      {
        orderId: created.order.id,
        pickupCode: created.order.pickupCode,
        orderChannel: created.order.orderChannel,
        status: created.order.status,
        estimatedPriceVnd: created.order.estimatedPriceVnd,
        isPriceEstimate: created.order.isPriceEstimate,
        requiresDeposit: created.order.status === "awaiting_deposit",
      },
      { status: created.replay ? 200 : 201 },
    );

    response.cookies.set(CUSTOMER_ORDERS_COOKIE, nextCookieValue, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: isHttpsRequest(request),
      maxAge: CUSTOMER_COOKIE_MAX_AGE_SECONDS,
    });

    return response;
  } catch (err) {
    if (!(err instanceof OrderQuotaError || err instanceof OrderInputError || err instanceof ZodError)) {
      recordFailure("orders", err);
    }
    if (err instanceof OrderQuotaError) {
      return NextResponse.json({ error: err.message }, {
        status: 429,
        headers: { "Retry-After": String(err.seconds) },
      });
    }
    if (err instanceof OrderInputError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof ZodError) {
      const issue = err.issues[0];
      const error = issue?.path[0] === "uploadProof" || issue?.code === "custom"
        ? issue.message
        : "Dữ liệu đơn hàng chưa hợp lệ. Vui lòng kiểm tra lại.";
      return NextResponse.json({ error }, { status: 400 });
    }
    // Keep a daily count only. A failed attempt can be retried successfully.
    try {
      const { db } = await getReadyDb();
      await db.execute(sql`
        INSERT INTO submission_failures (day, attempts)
        VALUES ((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 1)
        ON CONFLICT (day) DO UPDATE SET attempts = submission_failures.attempts + 1
      `);
    } catch {
      // Metrics are best effort when the database itself is unavailable.
    }
    return NextResponse.json(
      { error: "Máy chủ tạm thời gặp lỗi. Vui lòng gửi lại đơn sau ít phút." },
      { status: 503 },
    );
  }
}
