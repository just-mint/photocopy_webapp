import type { OrderStatus } from "./types";

export const COLOR_LABELS: Record<string, string> = {
  bw: "Đen trắng",
  color: "In màu",
};

export const SIDES_LABELS: Record<string, string> = {
  simplex: "In 1 mặt",
  duplex: "In 2 mặt",
};

export const ORIENTATION_LABELS: Record<string, string> = {
  auto: "Theo tệp",
  portrait: "Khổ dọc",
  landscape: "Khổ ngang",
};

export const COVER_LABELS: Record<string, string> = {
  none: "Không bìa",
  clear_plastic: "Bìa bóng kính",
  colored_cardstock: "Bìa màu",
  thick_cardstock: "Bìa cứng",
};

export const FINISHING_LABELS: Record<string, string> = {
  none: "Không gia công",
  staple: "Bấm kim",
  tape_bind: "Đóng cuốn băng keo",
  spiral_bind: "Đóng lò xo",
  laminate: "Ép plastic",
};

export const ORDER_STATUS_META: Record<
  OrderStatus,
  { label: string; description: string; badgeClass: string }
> = {
  queued: {
    label: "Chờ xử lý",
    description: "Đơn đã vào hàng đợi, quầy sẽ sớm nhận in.",
    badgeClass: "border-[#291B16] bg-[#FFF3D9] text-[#291B16]",
  },
  awaiting_deposit: {
    label: "Chờ đặt cọc",
    description:
      "Đơn giá trị cao cần chuyển khoản đặt cọc qua VietQR trước khi in (nếu đang đứng tại quầy, báo nhân viên để in ngay).",
    badgeClass: "border-[#984500] bg-[#FFEDAB] text-[#875500]",
  },
  printing: {
    label: "Đang in & gia công",
    description: "Quầy đang tiến hành in và hoàn thiện tài liệu của bạn.",
    badgeClass: "border-[#861B16] bg-[#FFD9CB] text-[#861B16]",
  },
  ready: {
    label: "Đã in xong · Mời nhận",
    description: "Tài liệu đã sẵn sàng. Vui lòng đọc mã lấy đơn tại quầy.",
    badgeClass: "border-[#176347] bg-[#D6EED9] text-[#104632]",
  },
  picked_up: {
    label: "Đã giao & thanh toán",
    description: "Đơn hàng đã hoàn tất.",
    badgeClass: "border-[#685046] bg-[#F2E3C5] text-[#685046]",
  },
  cancelled: {
    label: "Đã hủy",
    description: "Đơn hàng này đã được hủy.",
    badgeClass: "border-[#AE1423] bg-[#FFD9CB] text-[#861B16]",
  },
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
