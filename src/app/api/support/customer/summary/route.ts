import { type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import { getCurrentCustomerAccount } from "@/server/customer-auth";
import { getCustomerSupportSummary } from "@/server/support";
import { noStoreJson } from "@/server/support-http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { db } = await getReadyDb();
  const account = await getCurrentCustomerAccount(db, request.cookies);
  if (!account) {
    return noStoreJson({ authenticated: false });
  }

  const orderId = request.nextUrl.searchParams.get("orderId");
  const summary = await getCustomerSupportSummary(db, account, orderId);
  return noStoreJson({ authenticated: true, ...summary });
}
