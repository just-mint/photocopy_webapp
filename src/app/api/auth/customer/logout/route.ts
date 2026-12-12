import { NextResponse, type NextRequest } from "next/server";
import { CUSTOMER_SESSION_COOKIE_NAME } from "@/auth/customer-session";
import { isHttpsRequest } from "@/auth/http";

export async function POST(request: NextRequest) {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(CUSTOMER_SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isHttpsRequest(request),
    maxAge: 0,
  });
  return response;
}
