import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { z } from "zod";
import { maskCustomerName, maskPhoneLast3 } from "@/auth/order-access";
import { OrderStatusClient } from "@/components/OrderStatusClient";
import { getReadyDb } from "@/db";
import { orders } from "@/db/schema";
import { canReadOrder, hasCustomerOrderAccess } from "@/server/order-auth";
import { getAuthorizedOrderDetails } from "@/server/orders";

export const dynamic = "force-dynamic";

const uuidSchema = z.string().uuid();

export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    notFound();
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
    notFound();
  }

  const cookieStore = await cookies();
  const authorized = await canReadOrder(
    cookieStore,
    orderRow.id,
    orderRow.accessTokenHash,
    orderRow.customerAccountId,
  );

  if (!authorized) {
    return (
      <div className="min-h-screen">
        <OrderStatusClient
          authorized={false}
          orderId={orderRow.id}
          pickupCode={orderRow.pickupCode}
          maskedCustomerName={maskCustomerName(orderRow.customerName)}
          phoneLast3={maskPhoneLast3(orderRow.customerPhone)}
        />
      </div>
    );
  }

  const [details, canSubmitFeedback] = await Promise.all([
    getAuthorizedOrderDetails(db, orderRow.id),
    hasCustomerOrderAccess(
      cookieStore,
      orderRow.id,
      orderRow.accessTokenHash,
      orderRow.customerAccountId,
    ),
  ]);
  if (!details) {
    notFound();
  }

  return (
    <div className="min-h-screen">
      <OrderStatusClient
        authorized={true}
        data={details}
        canSubmitFeedback={canSubmitFeedback}
      />
    </div>
  );
}
