import { PinLoginForm } from "@/components/PinLoginForm";

export default async function OwnerPinPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const redirectTo =
    next && next.startsWith("/counter/") ? next : "/counter/settings";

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
