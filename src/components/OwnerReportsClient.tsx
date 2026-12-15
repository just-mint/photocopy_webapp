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
          <h1 className="text-heading font-semibold text-ink">
            Tổng kết doanh thu ngày (Đơn web)
          </h1>
          <p className="mt-1 text-sm text-muted">
            Thống kê các đơn đã giao và thu tiền qua Tiền mặt hoặc VietQR.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center border border-line bg-subtle p-0.5">
            <button
              type="button"
              onClick={() => void loadDate(todayIso)}
              className={`px-2.5 py-1 text-xs font-bold transition-colors ${
                selectedDate === todayIso
                  ? "bg-accent text-inverse"
                  : "text-ink hover:bg-hover"
              }`}
            >
              Hôm nay
            </button>
            <button
              type="button"
              onClick={() => void loadDate(yesterdayIso)}
              className={`px-2.5 py-1 text-xs font-bold transition-colors ${
                selectedDate === yesterdayIso
                  ? "bg-accent text-inverse"
                  : "text-ink hover:bg-hover"
              }`}
            >
              Hôm qua
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <Calendar className="h-4 w-4 text-muted" />
            <label htmlFor="report-date" className="sr-only">
              Chọn ngày báo cáo
            </label>
            <input
              id="report-date"
              type="date"
              value={selectedDate}
              onChange={(e) => void loadDate(e.target.value)}
              className="field px-3 py-1.5 font-mono text-sm text-ink tabular-nums"
            />
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="action-sm inline-flex select-none items-center gap-1.5 bg-accent px-3.5 py-1.5 text-xs font-bold text-inverse hover:bg-accent-hover"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Xuất CSV (Excel)</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="paper-card p-5">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Tổng doanh thu đã thu</span>
            <CheckCircle2 className="h-4 w-4 text-success" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold text-ink tabular-nums">
            {formatVnd(report.grandTotalVnd)}
          </p>
        </div>

        <div className="paper-card p-5">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Tiền mặt tại quầy</span>
            <Banknote className="h-4 w-4 text-muted" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold text-ink tabular-nums">
            {formatVnd(report.cashTotalVnd)}
          </p>
        </div>

        <div className="paper-card p-5">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Chuyển khoản VietQR</span>
            <QrCode className="h-4 w-4 text-accent" />
          </div>
          <p className="mt-2 font-mono text-2xl font-semibold text-accent tabular-nums">
            {formatVnd(report.vietqrTotalVnd)}
          </p>
        </div>

        <div className="paper-card p-5">
          <p className="text-xs text-muted">Số lượng đơn trong ngày</p>
          <p className="mt-2 font-mono text-sm font-semibold text-ink tabular-nums">
            {report.completedCount} hoàn tất · {report.activeCount} đang mở ·{" "}
            {report.cancelledCount} hủy
          </p>
        </div>
      </div>

      {/* Order table */}
      <div className="paper-card p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-ink">
            Danh sách đơn ngày {report.businessDate} ({report.totalOrders} đơn)
          </h2>
          {loading ? (
            <span className="text-xs text-muted">Đang tải...</span>
          ) : null}
        </div>

        {report.orders.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">
            Không có đơn hàng nào trong ngày này.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <th className="py-2 pr-4 font-medium">Mã đơn</th>
                  <th className="py-2 pr-4 font-medium">Khách hàng</th>
                  <th className="py-2 pr-4 font-medium">Trạng thái</th>
                  <th className="py-2 pr-4 font-medium">Thanh toán</th>
                  <th className="py-2 text-right font-medium">Số tiền</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {report.orders.map((item) => {
                  const statusMeta = ORDER_STATUS_META[item.status];
                  return (
                    <tr key={item.id}>
                      <td className="py-2.5 pr-4 font-mono font-semibold tabular-nums">
                        <Link
                          href={`/orders/${item.id}`}
                          className="text-accent hover:underline"
                        >
                          {item.pickupCode}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-4 text-ink">
                        {item.customerName}
                      </td>
                      <td className="py-2.5 pr-4">
                        <span
                          className={`inline-block rounded-control border px-2 py-0.5 text-xs font-medium ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-muted">
                        {item.paymentMethod === "cash"
                          ? "Tiền mặt"
                          : item.paymentMethod === "vietqr"
                            ? "VietQR"
                            : "—"}
                      </td>
                      <td className="py-2.5 text-right font-mono font-semibold text-ink tabular-nums">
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
