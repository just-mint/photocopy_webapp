import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getReadyDb } from "@/db";
import { applyOperatorOrderAction } from "@/server/counter";
import { notifyCustomerOrderUpdate } from "@/server/web-push";

const uuidSchema = z.string().uuid();

export async function PATCH(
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu thao tác không hợp lệ." },
      { status: 400 },
    );
  }

  const { db } = await getReadyDb();
  const result = await applyOperatorOrderAction(db, id, body);

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.statusCode },
    );
  }

  await notifyCustomerOrderUpdate(
    db,
    result.previousOrder,
    result.order,
    result.appliedAction,
  );

  return NextResponse.json({
    ok: true,
    hadInFlightPrintingDispatches: Boolean(result.hadInFlightPrintingDispatches),
    order: {
      id: result.order.id,
      status: result.order.status,
      finalPriceVnd: result.order.finalPriceVnd,
      isPriceEstimate: result.order.isPriceEstimate,
      paymentMethod: result.order.paymentMethod,
      depositPaid: result.order.depositPaid,
      operatorNote: result.order.operatorNote,
    },
  });
}
