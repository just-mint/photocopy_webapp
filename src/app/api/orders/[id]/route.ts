import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { maskCustomerName, maskPhoneLast3 } from "@/auth/order-access";
import { getReadyDb } from "@/db";
import { orders } from "@/db/schema";
import { canReadOrder } from "@/server/order-auth";
import { getAuthorizedOrderDetails } from "@/server/orders";

export const dynamic = "force-dynamic";

const uuidSchema = z.string().uuid();

export async function GET(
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
      pickupCode: orders.pickupCode,
      customerName: orders.customerName,
      customerPhone: orders.customerPhone,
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
      {
        requiresVerification: true,
        pickupCode: orderRow.pickupCode,
        maskedCustomerName: maskCustomerName(orderRow.customerName),
        phoneLast3: maskPhoneLast3(orderRow.customerPhone),
      },
      { status: 403 },
    );
  }

  const details = await getAuthorizedOrderDetails(db, orderRow.id);
  if (!details) {
    return NextResponse.json(
      { error: "Không tìm thấy đơn hàng." },
      { status: 404 },
    );
  }

  return NextResponse.json(details);
}
