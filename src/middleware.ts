import { NextResponse, type NextRequest } from "next/server";
import {
  COUNTER_COOKIE_NAME,
  OWNER_COOKIE_NAME,
  getSessionSecret,
  verifySessionToken,
} from "@/auth/token-edge";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname === "/counter/login") {
    return NextResponse.next();
  }

  const secret = getSessionSecret();
  const counterToken = request.cookies.get(COUNTER_COOKIE_NAME)?.value;
  const counterAuth = await verifySessionToken(counterToken, "counter", secret);

  if (!counterAuth.valid) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Vui lòng đăng nhập mã PIN quầy." },
        { status: 401 },
      );
    }
    const loginUrl = new URL("/counter/login", request.url);
    if (pathname !== "/counter") {
      loginUrl.searchParams.set("next", pathname);
    }
    return NextResponse.redirect(loginUrl);
  }

  const requiresOwner =
    pathname.startsWith("/counter/settings") ||
    pathname.startsWith("/counter/reports") ||
    pathname.startsWith("/api/owner");

  if (requiresOwner) {
    const ownerToken = request.cookies.get(OWNER_COOKIE_NAME)?.value;
    const ownerAuth = await verifySessionToken(ownerToken, "owner", secret);
    if (!ownerAuth.valid) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json(
          { error: "Cần xác nhận mã PIN chủ quán." },
          { status: 403 },
        );
      }
      const ownerUrl = new URL("/counter/owner", request.url);
      ownerUrl.searchParams.set("next", pathname);
      return NextResponse.redirect(ownerUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/counter",
    "/counter/:path*",
    "/api/counter/:path*",
    "/api/owner/:path*",
  ],
};
