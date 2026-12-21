"use client";

import { Banknote, Calendar, CheckCircle2, Download, QrCode } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  buildDailyReportCsv,
  shiftBusinessDateIso,
} from "@/domain/counter-tools";
import { ORDER_STATUS_META } from "@/domain/labels";
import { formatVnd } from "@/domain/pricing";
import type { DailyReportData } from "@/server/owner";

interface OwnerReportsClientProps {
  initialReport: DailyReportData;
}

export function OwnerReportsClient({ initialReport }: OwnerReportsClientProps) {
  const [report, setReport] = useState<DailyReportData>(initialReport);
  const [selectedDate, setSelectedDate] = useState(initialReport.businessDate);
  const [loading, setLoading] = useState(false);

  async function loadDate(dateIso: string) {
    setSelectedDate(dateIso);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/owner/reports?date=${encodeURIComponent(dateIso)}`,
        { cache: "no-store" },
      );
      if (res.ok) {
        setReport((await res.json()) as DailyReportData);
      }
    } finally {
      setLoading(false);
    }
  }

  const todayIso = initialReport.businessDate;
  const yesterdayIso = shiftBusinessDateIso(todayIso, -1);

  function handleExportCsv() {
    const csv = buildDailyReportCsv(report);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `bao-cao-photocopy-115-${report.businessDate}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="paper-card flex flex-wrap items-center justify-between gap-4 p-6">
        <div>
          <h1 className="text-lg font-semibold text-[#291B16]">
            Tổng kết doanh thu ngày (Đơn web)
          </h1>
          <p className="mt-1 text-sm text-[#685046]">
            Thống kê các đơn đã giao và thu tiền qua Tiền mặt hoặc VietQR.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center border-2 border-[#291B16] bg-[#F2E3C5] p-0.5">
            <button
              type="button"
              onClick={() => void loadDate(todayIso)}
              className={`px-2.5 py-1 text-xs font-bold transition-colors ${
                selectedDate === todayIso
                  ? "bg-[#176347] text-white"
                  : "text-[#291B16] hover:bg-[#FFF3D9]"
              }`}
            >
              Hôm nay
            </button>
            <button
              type="button"
              onClick={() => void loadDate(yesterdayIso)}
              className={`px-2.5 py-1 text-xs font-bold transition-colors ${
                selectedDate === yesterdayIso
                  ? "bg-[#176347] text-white"
                  : "text-[#291B16] hover:bg-[#FFF3D9]"
              }`}
            >
              Hôm qua
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <Calendar className="h-4 w-4 text-[#685046]" />
            <label htmlFor="report-date" className="sr-only">
              Chọn ngày báo cáo
            </label>
            <input
              id="report-date"
              type="date"
              value={selectedDate}
              onChange={(e) => void loadDate(e.target.value)}
              className="pixel-inset px-3 py-1.5 font-mono text-sm text-[#291B16] tabular-nums outline-none"
            />
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="pixel-btn-sm inline-flex select-none items-center gap-1.5 bg-[#176347] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#104632]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Xuất CSV (Excel)</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="paper-card p-5">
          <div className="flex items-center justify-between text-xs text-[#685046]">
            <span>Tổng doanh thu đã thu</span>
            <CheckCircle2 className="h-4 w-4 text-[#176347]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#291B16] tabular-nums">
            {formatVnd(report.grandTotalVnd)}
          </p>
        </div>

        <div className="paper-card p-5">
          <div className="flex items-center justify-between text-xs text-[#685046]">
            <span>Tiền mặt tại quầy</span>
            <Banknote className="h-4 w-4 text-[#685046]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#291B16] tabular-nums">
            {formatVnd(report.cashTotalVnd)}
          </p>
        </div>

        <div className="paper-card p-5">
          <div className="flex items-center justify-between text-xs text-[#685046]">
            <span>Chuyển khoản VietQR</span>
            <QrCode className="h-4 w-4 text-[#176347]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#176347] tabular-nums">
            {formatVnd(report.vietqrTotalVnd)}
          </p>
        </div>

        <div className="paper-card p-5">
          <p className="text-xs text-[#685046]">Số lượng đơn trong ngày</p>
          <p className="mt-2 font-mono text-sm font-semibold text-[#291B16] tabular-nums">
            {report.completedCount} hoàn tất · {report.activeCount} đang mở ·{" "}
            {report.cancelledCount} hủy
          </p>
        </div>
      </div>

      {/* Order table */}
      <div className="paper-card p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#291B16]">
            Danh sách đơn ngày {report.businessDate} ({report.totalOrders} đơn)
          </h2>
          {loading ? (
            <span className="text-xs text-[#685046]">Đang tải...</span>
          ) : null}
        </div>

        {report.orders.length === 0 ? (
          <p className="py-6 text-center text-sm text-[#685046]">
            Không có đơn hàng nào trong ngày này.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#F2E3C5] text-xs text-[#685046]">
                  <th className="py-2 pr-4 font-medium">Mã đơn</th>
                  <th className="py-2 pr-4 font-medium">Khách hàng</th>
                  <th className="py-2 pr-4 font-medium">Trạng thái</th>
                  <th className="py-2 pr-4 font-medium">Thanh toán</th>
                  <th className="py-2 text-right font-medium">Số tiền</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2E3C5]">
                {report.orders.map((item) => {
                  const statusMeta = ORDER_STATUS_META[item.status];
                  return (
                    <tr key={item.id}>
                      <td className="py-2.5 pr-4 font-mono font-semibold tabular-nums">
                        <Link
                          href={`/orders/${item.id}`}
                          className="text-[#176347] hover:underline"
                        >
                          {item.pickupCode}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-4 text-[#291B16]">
                        {item.customerName}
                      </td>
                      <td className="py-2.5 pr-4">
                        <span
                          className={`inline-block rounded-md border px-2 py-0.5 text-xs font-medium ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-[#685046]">
                        {item.paymentMethod === "cash"
                          ? item.depositAmountVnd
                            ? `VietQR ${formatVnd(item.depositAmountVnd)} + Tiền mặt ${formatVnd(item.amountVnd - item.depositAmountVnd)}`
                            : "Tiền mặt"
                          : item.paymentMethod === "vietqr"
                            ? "VietQR"
                            : "—"}
                      </td>
                      <td className="py-2.5 text-right font-mono font-semibold text-[#291B16] tabular-nums">
                        {formatVnd(item.amountVnd)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
