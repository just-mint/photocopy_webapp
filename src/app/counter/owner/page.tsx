import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  OWNER_COOKIE_NAME,
  getSessionSecret,
  verifySessionToken,
} from "@/auth/token-edge";
import { PinLoginForm } from "@/components/PinLoginForm";

export const dynamic = "force-dynamic";

export default async function OwnerPinPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const [{ next }, cookieStore] = await Promise.all([searchParams, cookies()]);
  const redirectTo =
    next && next.startsWith("/counter/") ? next : "/counter/settings";

  const auth = await verifySessionToken(
    cookieStore.get(OWNER_COOKIE_NAME)?.value,
    "owner",
    getSessionSecret(),
  );
  if (auth.valid) {
    redirect(redirectTo);
  }

  return (
    <PinLoginForm
      title="Xác nhận mã PIN Chủ quán"
      subtitle="Khu vực này bảo vệ bảng giá in, tài khoản VietQR và báo cáo doanh thu."
      endpoint="/api/auth/owner/login"
      redirectTo={redirectTo}
      inputLabel="Mã PIN chủ quán"
      submitLabel="Xác nhận quyền chủ quán"
      backHref="/counter"
      backLabel="Quay lại Hàng đợi quầy"
    />
  );
}
