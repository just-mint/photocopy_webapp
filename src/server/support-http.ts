import { NextResponse, type NextRequest } from "next/server";
import {
  COUNTER_COOKIE_NAME,
  getSessionSecret,
  verifySessionToken,
} from "@/auth/token-edge";
import type { AppDatabase } from "@/db/bootstrap";
import {
  getCurrentCustomerAccount,
  type PublicCustomerAccount,
} from "@/server/customer-auth";

export function noStoreJson(data: unknown, status: number = 200): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function readJsonBody(
  request: NextRequest,
): Promise<{ ok: true; data: unknown } | { ok: false; response: NextResponse }> {
  try {
    const data: unknown = await request.json();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: noStoreJson({ error: "Dữ liệu JSON không hợp lệ." }, 400),
    };
  }
}

export async function requireCustomerAccount(
  db: AppDatabase,
  request: NextRequest,
): Promise<
  | { ok: true; account: PublicCustomerAccount }
  | { ok: false; response: NextResponse }
> {
  const account = await getCurrentCustomerAccount(db, request.cookies);
  if (!account) {
    return {
      ok: false,
      response: noStoreJson(
        { error: "Vui lòng đăng nhập tài khoản khách hàng." },
        401,
      ),
    };
  }
  return { ok: true, account };
}

export async function requireCounterSession(
  request: NextRequest,
): Promise<NextResponse | null> {
  const token = request.cookies.get(COUNTER_COOKIE_NAME)?.value;
  const auth = await verifySessionToken(token, "counter", getSessionSecret());
  if (!auth.valid) {
    return noStoreJson({ error: "Vui lòng đăng nhập mã PIN quầy." }, 401);
  }
  return null;
}
