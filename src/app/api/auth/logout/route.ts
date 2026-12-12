import { NextResponse, type NextRequest } from "next/server";
import { isHttpsRequest } from "@/auth/http";
import { COUNTER_COOKIE_NAME, OWNER_COOKIE_NAME } from "@/auth/token-edge";

export async function POST(request: NextRequest) {
  const response = NextResponse.json({ ok: true });
  const secure = isHttpsRequest(request);
  response.cookies.set(COUNTER_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: 0,
  });
  response.cookies.set(OWNER_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    maxAge: 0,
  });
  return response;
}
