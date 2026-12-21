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
        className="pixel-card mb-5 p-4 text-sm text-[#685046]"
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
    <details className="pixel-card mb-5 min-w-0 p-5">
      <summary className="cursor-pointer select-none text-base font-bold text-[#291B16]">
        Tổng quan 7 ngày gần nhất
      </summary>

      <div
        className="mt-4 overflow-x-auto border-2 border-[#291B16]"
        tabIndex={0}
      >
        <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
          <thead className="border-b-2 border-[#291B16] bg-[#F2E3C5] text-xs font-bold text-[#685046]">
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
          <tbody className="divide-y divide-[#291B16]/15 bg-[#FFFCF2] text-[#291B16]">
            {data.days.map((day) => (
              <tr key={day.day} className="hover:bg-[#FFF3D9]">
                <th
                  scope="row"
                  className="px-3 py-2 font-mono font-semibold text-[#291B16]"
                >
                  {day.day.slice(5).split("-").reverse().join("/")}
                </th>
                <td className="px-3 py-2">{day.placed}</td>
                <td className="px-3 py-2 font-semibold text-[#176347]">
                  {day.completed}
                </td>
                <td className="px-3 py-2 text-[#685046]">{day.cancelled}</td>
                <td className="px-3 py-2 text-[#AE1423]">{day.failures}</td>
                <td className="px-3 py-2 font-mono font-bold text-[#291B16]">
                  {formatVnd(Number(day.revenue))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-2.5 text-xs text-[#685046]">
        Doanh thu tính theo ngày giao. Lỗi gửi đơn là số lần máy chủ ghi nhận
        lỗi 503 từ khi bật thống kê, có thể gồm lượt thử lại.
      </p>

      <div className="mt-4 grid gap-4 border-t-2 border-dashed border-[#291B16]/25 pt-4 text-sm md:grid-cols-2">
        <section className="border-2 border-[#291B16] bg-[#FFF3D9] p-3.5">
          <h3 className="text-xs font-bold uppercase tracking-wide text-[#685046]">
            Kiểu in phổ biến (7 ngày)
          </h3>
          <div className="mt-2 space-y-1 text-xs text-[#291B16]">
            {!data.popular.length ? (
              <p className="text-[#685046]">Chưa có đơn.</p>
            ) : null}
            {data.popular.map((row) => (
              <p key={[row.paper_size, row.color_mode, row.sides].join("-")}>
                <strong>{row.paper_size}</strong> ·{" "}
                {COLOR_LABELS[row.color_mode]} · {SIDES_LABELS[row.sides]} —{" "}
                <span className="font-mono font-bold">{row.jobs} mục</span>
              </p>
            ))}
          </div>
        </section>

        <section className="border-2 border-[#291B16] bg-[#FFF3D9] p-3.5">
          <h3 className="text-xs font-bold uppercase tracking-wide text-[#685046]">
            Hệ thống khi mở báo cáo
          </h3>
          <dl className="mt-2 space-y-1 text-xs text-[#291B16]">
            <div className="flex justify-between gap-2">
              <dt className="text-[#685046]">Cơ sở dữ liệu:</dt>
              <dd className="font-mono font-bold">{adapter} · Đã kết nối</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#685046]">Tệp gốc đang lưu (ước tính):</dt>
              <dd className="font-mono font-bold">
                {formatBytes(data.bytes)}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#685046]">Kho tệp:</dt>
              <dd className="font-mono font-bold">{storage}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#685046]">Chuyển Office:</dt>
              <dd className="font-bold">
                {isOfficeConverterConfigured() ? "Đã cấu hình" : "Thủ công"}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[#685046]">Lịch dọn tệp:</dt>
              <dd className="font-bold">
                {process.env.CRON_SECRET?.trim() ? "Đã đặt khóa" : "Chưa đặt khóa"}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </details>
  );
}
