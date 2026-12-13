import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  COUNTER_COOKIE_NAME,
  getSessionSecret,
  verifySessionToken,
} from "@/auth/token-edge";
import { PinLoginForm } from "@/components/PinLoginForm";

export const dynamic = "force-dynamic";

export default async function CounterLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const [{ next }, cookieStore] = await Promise.all([searchParams, cookies()]);
  const redirectTo =
    next && next.startsWith("/counter") ? next : "/counter";

  const auth = await verifySessionToken(
    cookieStore.get(COUNTER_COOKIE_NAME)?.value,
    "counter",
    getSessionSecret(),
  );
  if (auth.valid) {
    redirect(redirectTo);
  }

  return (
    <PinLoginForm
      title="Đăng nhập Quầy in"
      subtitle="Nhập mã PIN quầy để xem hàng đợi, tải file khách gửi và xác nhận đơn."
      endpoint="/api/auth/counter/login"
      redirectTo={redirectTo}
      inputLabel="Mã PIN quầy"
      submitLabel="Mở màn hình quầy"
      backHref="/"
      backLabel="Quay lại trang chủ"
    />
  );
}
