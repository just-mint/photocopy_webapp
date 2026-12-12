import { NextResponse, type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import { getCurrentCustomerAccount } from "@/server/customer-auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { db } = await getReadyDb();
  const account = await getCurrentCustomerAccount(db, request.cookies);
  return NextResponse.json(
    { account },
    { headers: { "Cache-Control": "no-store" } },
  );
}
