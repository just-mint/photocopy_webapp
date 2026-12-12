import { PinLoginForm } from "@/components/PinLoginForm";

export default async function CounterLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const redirectTo =
    next && next.startsWith("/counter") ? next : "/counter";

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
