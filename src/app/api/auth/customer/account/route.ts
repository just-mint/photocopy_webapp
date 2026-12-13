import { NextResponse, type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import {
  getCurrentCustomerAccount,
  updateCustomerAccountSecurity,
} from "@/server/customer-auth";

export async function PATCH(request: NextRequest) {
  const { db } = await getReadyDb();
  const account = await getCurrentCustomerAccount(db, request.cookies);
  if (!account) {
    return NextResponse.json(
      { error: "Vui lòng đăng nhập tài khoản." },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu cập nhật không hợp lệ." },
      { status: 400 },
    );
  }

  const result = await updateCustomerAccountSecurity(db, account.id, body);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }

  return NextResponse.json({ ok: true, account: result.account });
}
