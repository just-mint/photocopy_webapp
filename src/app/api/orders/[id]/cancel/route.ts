import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getReadyDb } from "@/db";
import { orders } from "@/db/schema";
import { canReadOrder } from "@/server/order-auth";
import { cancelOrderByCustomer } from "@/server/orders";

const uuidSchema = z.string().uuid();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: "Mã đơn hàng không hợp lệ." },
      { status: 400 },
    );
  }

  const { db } = await getReadyDb();
  const [orderRow] = await db
    .select({
      id: orders.id,
      accessTokenHash: orders.accessTokenHash,
      customerAccountId: orders.customerAccountId,
    })
    .from(orders)
    .where(eq(orders.id, id))
    .limit(1);

  if (!orderRow) {
    return NextResponse.json(
      { error: "Không tìm thấy đơn hàng." },
      { status: 404 },
    );
  }

  const authorized = await canReadOrder(
    request.cookies,
    orderRow.id,
    orderRow.accessTokenHash,
    orderRow.customerAccountId,
  );
  if (!authorized) {
    return NextResponse.json(
      { error: "Vui lòng xác nhận 4 số cuối điện thoại trước khi hủy đơn." },
      { status: 403 },
    );
  }

  const result = await cancelOrderByCustomer({ db }, orderRow.id);
  if (!result.ok) {
    if (result.reason === "not_found") {
      return NextResponse.json(
        { error: "Không tìm thấy đơn hàng." },
        { status: 404 },
      );
    }
    return NextResponse.json(
      {
        error:
          "Đơn đã bắt đầu in hoặc đã hoàn tất nên không thể tự hủy. Vui lòng báo trực tiếp tại quầy.",
      },
      { status: 409 },
    );
  }

  return NextResponse.json({
    ok: true,
    status: result.order.status,
  });
}
