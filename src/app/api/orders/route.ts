import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { isHttpsRequest } from "@/auth/http";
import {
  CUSTOMER_COOKIE_MAX_AGE_SECONDS,
  CUSTOMER_ORDERS_COOKIE,
  appendCustomerOrderCookie,
} from "@/auth/order-access";
import { getReadyDb } from "@/db";
import { getCurrentCustomerAccount } from "@/server/customer-auth";
import { createOrder } from "@/server/orders";
import { notifyCounterNewOrder } from "@/server/web-push";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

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

    const created = await createOrder({ db, storage }, body, {
      customerAccountId: customerAccount?.id ?? null,
    });

    await notifyCounterNewOrder(db, created);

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
        requiresDeposit: created.quote.requiresDeposit,
      },
      { status: 201 },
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
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message ?? "Dữ liệu đơn hàng chưa hợp lệ." },
        { status: 400 },
      );
    }
    const message =
      err instanceof Error ? err.message : "Không thể tạo đơn hàng.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
