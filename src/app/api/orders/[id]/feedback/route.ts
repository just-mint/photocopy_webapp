import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getReadyDb } from "@/db";
import { orders, orderFeedback } from "@/db/schema";
import { hasCustomerOrderAccess } from "@/server/order-auth";

type Context = { params: Promise<{ id: string }> };
const input = z.object({ stars: z.number().int().min(1).max(5), comment: z.string().trim().max(500).default("") });

async function eligible(request: NextRequest, context: Context) {
  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) return null;
  const { db } = await getReadyDb();
  const [order] = await db.select({
    status: orders.status, token: orders.accessTokenHash, account: orders.customerAccountId,
  }).from(orders).where(eq(orders.id, id));
  if (order?.status !== "picked_up" ||
      !await hasCustomerOrderAccess(request.cookies, id, order.token, order.account)) return null;
  return { db, id };
}

export async function GET(request: NextRequest, context: Context) {
  const access = await eligible(request, context);
  if (!access) return new NextResponse(null, { status: 403 });
  const [existing] = await access.db.select({ id: orderFeedback.orderId })
    .from(orderFeedback).where(eq(orderFeedback.orderId, access.id));
  return NextResponse.json({ submitted: Boolean(existing) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest, context: Context) {
  const access = await eligible(request, context);
  if (!access) return new NextResponse(null, { status: 403 });
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new NextResponse(null, { status: 400 });
  const [created] = await access.db.insert(orderFeedback)
    .values({ orderId: access.id, ...parsed.data })
    .onConflictDoNothing().returning({ id: orderFeedback.orderId });
  return new NextResponse(null, { status: created ? 201 : 409 });
}
