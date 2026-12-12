import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { isHttpsRequest } from "@/auth/http";
import {
  CUSTOMER_COOKIE_MAX_AGE_SECONDS,
  CUSTOMER_ORDERS_COOKIE,
  appendCustomerOrderCookie,
} from "@/auth/order-access";
import { getReadyDb } from "@/db";
import { createOrder } from "@/server/orders";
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
    const created = await createOrder({ db, storage }, body);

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
