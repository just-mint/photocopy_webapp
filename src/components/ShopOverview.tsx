import { getReadyDb } from "@/db";
import { COLOR_LABELS, SIDES_LABELS, formatBytes } from "@/domain/labels";
import { formatVnd } from "@/domain/pricing";
import { isOfficeConverterConfigured } from "@/server/office-converter";
import { shopOverview } from "@/server/shop-overview";
import { getFileStorage } from "@/storage";

export async function ShopOverview() {
  const { db, adapter } = await getReadyDb();
  const data = await shopOverview(db).catch(() => null);
  if (!data) {
    return (
      <p
        role="status"
        className="paper-card mb-5 p-4 text-sm text-[#57534E]"
      >
        Tạm thời không tải được tổng quan tuần.
      </p>
    );
  }

  let storage = "Chưa cấu hình";
  try {
    storage = getFileStorage().adapter;
  } catch {
    // Keep reports accessible when storage is unavailable.
  }

  return (
    <details className="paper-card mb-5 min-w-0 p-5">
      <summary className="cursor-pointer select-none text-base font-semibold text-[#18181B]">
        Tổng quan 7 ngày gần nhất
      </summary>

      <div
        className="mt-4 overflow-x-auto rounded-lg border border-[#E6E2DA]"
        tabIndex={0}
      >
        <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
          <thead className="border-b border-[#E6E2DA] bg-[#FAF8F4] text-xs font-semibold text-[#57534E]">
            <tr>
              {[
                "Ngày",
                "Đơn mới",
                "Đã giao",
                "Đã hủy",
                "Lỗi gửi đơn",
                "Doanh thu",
              ].map((label) => (
                <th scope="col" key={label} className="px-3 py-2">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E6E2DA] bg-white text-[#18181B]">
            {data.days.map((day) => (
              <tr key={day.day} className="hover:bg-[#FAF8F4]/70">
                <th
                  scope="row"
                  className="px-3 py-2 font-mono font-medium text-[#18181B]"
                >
                  {day.day.slice(5).split("-").reverse().join("/")}
                </th>
                <td className="px-3 py-2">{day.placed}</td>
                <td className="px-3 py-2 font-medium text-[#15803D]">
                  {day.completed}
                </td>
                <td className="px-3 py-2 text-[#57534E]">{day.cancelled}</td>
                <td className="px-3 py-2 text-[#B91C1C]">{day.failures}</td>
                <td className="px-3 py-2 font-mono font-semibold text-[#18181B]">
                  {formatVnd(Number(day.revenue))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-2.5 text-xs text-[#57534E]">
        Doanh thu tính theo ngày giao. Lỗi gửi đơn là số lần máy chủ ghi nhận
        lỗi 503 từ khi bật thống kê, có thể gồm lượt thử lại.
      </p>

      <div className="mt-4 grid gap-4 border-t border-[#E6E2DA] pt-4 text-sm md:grid-cols-2">
        <section className="rounded-lg border border-[#E6E2DA] bg-[#FAF8F4] p-3.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[#57534E]">
            Kiểu in phổ biến (7 ngày)
          </h3>
          <div className="mt-2 space-y-1 text-xs text-[#18181B]">
            {!data.popular.length ? (
              <p className="text-[#57534E]">Chưa có đơn.</p>
            ) : null}
            {data.popular.map((row) => (
              <p key={[row.paper_size, row.color_mode, row.sides].join("-")}>
                <strong>{row.paper_size}</strong> ·{" "}
                {COLOR_LABELS[row.color_mode]} · {SIDES_LABELS[row.sides]} —{" "}
                <span className="font-mono font-semibold">{row.jobs} mục</span>
              </p>
            ))}
          </div>
        </section>

        <section className="rounded-lg border border-[#E6E2DA] bg-[#FAF8F4] p-3.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[#57534E]">
            Hệ thống khi mở báo cáo
          </h3>
          <dl className="mt-2 space-y-1 text-xs text-[#18181B]">
            <div className="flex justify-between gap-2">
              <dt className="text-[#57534E]">Cơ sở dữ liệu:</dt>
              <dd className="font-mono font-semibold">{adapter} · Đã kết nối</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#57534E]">Tệp gốc đang lưu (ước tính):</dt>
              <dd className="font-mono font-semibold">
                {formatBytes(data.bytes)}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#57534E]">Kho tệp:</dt>
              <dd className="font-mono font-semibold">{storage}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#57534E]">Chuyển Office:</dt>
              <dd className="font-semibold">
                {isOfficeConverterConfigured() ? "Đã cấu hình" : "Thủ công"}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#57534E]">Lịch dọn tệp:</dt>
              <dd className="font-semibold">
                {process.env.CRON_SECRET?.trim() ? "Đã đặt khóa" : "Chưa đặt khóa"}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </details>
  );
}
