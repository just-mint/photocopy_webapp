import { getReadyDb } from "@/db";
import { COLOR_LABELS, SIDES_LABELS, formatBytes } from "@/domain/labels";
import { formatVnd } from "@/domain/pricing";
import { shopOverview } from "@/server/shop-overview";
import { isOfficeConverterConfigured } from "@/server/office-converter";
import { getFileStorage } from "@/storage";

export async function ShopOverview() {
  const { db, adapter } = await getReadyDb();
  const data = await shopOverview(db).catch(() => null);
  if (!data) return <p role="status">Tạm thời không tải được tổng quan tuần.</p>;
  let storage = "Chưa cấu hình";
  try {
    storage = getFileStorage().adapter;
  } catch {
    // Keep reports accessible when storage is unavailable.
  }
  return (
    <details className="paper-card mb-5 min-w-0 p-4">
      <summary className="cursor-pointer font-bold">Tổng quan 7 ngày gần nhất</summary>
      <div className="my-4 overflow-x-auto" tabIndex={0}>
        <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
          <thead><tr>
            {["Ngày", "Đơn mới", "Đã giao", "Đã hủy", "Lỗi gửi đơn", "Doanh thu"].map(label =>
              <th scope="col" key={label} className="px-2 py-1">{label}</th>)}
          </tr></thead>
          <tbody>{data.days.map(day => (
            <tr className="border-t" key={day.day}>
              <th scope="row" className="px-2 py-2">{day.day.slice(5).split("-").reverse().join("/")}</th>
              <td className="px-2">{day.placed}</td>
              <td className="px-2">{day.completed}</td>
              <td className="px-2">{day.cancelled}</td>
              <td className="px-2">{day.failures}</td>
              <td className="px-2">{formatVnd(Number(day.revenue))}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="text-xs">Doanh thu tính theo ngày giao. Lỗi gửi đơn là số lần máy chủ ghi nhận lỗi 503 từ khi bật thống kê, có thể gồm lượt thử lại.</p>
      <div className="mt-4 grid gap-4 text-sm md:grid-cols-2">
        <section>
          <h3 className="font-bold">Kiểu in phổ biến</h3>
          {!data.popular.length && <p>Chưa có đơn.</p>}
          {data.popular.map(row => (
            <p key={[row.paper_size, row.color_mode, row.sides].join("-")}>
              {row.paper_size} · {COLOR_LABELS[row.color_mode]} · {SIDES_LABELS[row.sides]} — {row.jobs} mục
            </p>
          ))}
        </section>
        <section>
          <h3 className="font-bold">Hệ thống khi mở báo cáo</h3>
          <p>Cơ sở dữ liệu {adapter} · Đã kết nối</p>
          <p>Tệp gốc đang lưu (ước tính) · {formatBytes(data.bytes)}</p>
          <p>Kho tệp · {storage}</p>
          <p>Chuyển Office · {isOfficeConverterConfigured() ? "Đã cấu hình" : "Thủ công"}</p>
          <p>Lịch dọn tệp · {process.env.CRON_SECRET?.trim() ? "Đã đặt khóa" : "Chưa đặt khóa"}</p>
        </section>
      </div>
    </details>
  );
}
