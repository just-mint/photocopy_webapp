import { describe, expect, it } from "vitest";
import {
  buildDailyReportCsv,
  computeOrderWaitStatus,
  formatOrderSummaryText,
  matchesCounterOrderSearch,
  normalizeSearchText,
  shiftBusinessDateIso,
} from "@/domain/counter-tools";
import type { CounterOrderItem } from "@/server/counter";
import type { DailyReportData } from "@/server/owner";

function makeSampleOrder(
  overrides: Partial<CounterOrderItem> = {},
): CounterOrderItem {
  return {
    id: "ord-1",
    pickupCode: "A012",
    businessDate: "2026-12-06",
    customerName: "Nguyễn Văn Định",
    customerPhone: "0912345678",
    orderChannel: "direct",
    status: "queued",
    isPriceEstimate: false,
    estimatedPriceVnd: 24000,
    finalPriceVnd: null,
    paymentMethod: "none",
    depositPaid: true,
    operatorNote: null,
    createdAt: "2026-12-06T03:00:00.000Z",
    closedAt: null,
    filesPurgedAt: null,
    jobs: [
      {
        id: "job-1",
        sortOrder: 0,
        jobKind: "pdf",
        originalFilenames: ["Báo_cáo_tốt_nghiệp_chính.pdf"],
        hasPrintPdf: true,
        totalSizeBytes: 1_500_000,
        detectedPages: 40,
        copies: 2,
        colorMode: "bw",
        sides: "duplex",
        paperSize: "A4",
        paperOrientation: "portrait",
        coverType: "clear_plastic",
        pageRange: "all",
        pagesPerSide: 1,
        finishing: "spiral_bind",
        bindingGutter: false,
        customerNote: "Đóng gáy lò xo trắng giúp em",
        jobPriceVnd: 24000,
      },
    ],
    ...overrides,
  };
}

describe("counter-tools", () => {
  it("normalizes Vietnamese text including đ/Đ for diacritic-insensitive search", () => {
    expect(normalizeSearchText("  Nguyễn Văn Định  ")).toBe("nguyen van dinh");

    const order = makeSampleOrder();
    expect(matchesCounterOrderSearch(order, "")).toBe(true);
    expect(matchesCounterOrderSearch(order, "a012")).toBe(true);
    expect(matchesCounterOrderSearch(order, "van dinh")).toBe(true);
    expect(matchesCounterOrderSearch(order, "5678")).toBe(true);
    expect(matchesCounterOrderSearch(order, "bao_cao_tot")).toBe(true);
    expect(matchesCounterOrderSearch(order, "khong_ton_tai")).toBe(false);
  });

  it("formats crisp Zalo/counter summary text with all job specs", () => {
    const text = formatOrderSummaryText(makeSampleOrder(), "Photocopy 115");
    expect(text).toContain(
      "[A012] Photocopy 115 (Tại quầy) — Nguyễn Văn Định (0912345678)",
    );
    expect(text).toContain("Trạng thái: Chờ xử lý · Đã nhận cọc");
    expect(text).toContain(
      "1) Báo_cáo_tốt_nghiệp_chính.pdf — ×2 bản · A4 · Khổ dọc",
    );
    expect(text).toContain("40 trang");
    expect(text).toContain("Đóng lò xo");
    expect(text).toContain("Khách dặn: Đóng gáy lò xo trắng giúp em");
    expect(text).toContain("Tổng tiền: 24.000đ");

    const withAuto = formatOrderSummaryText(
      makeSampleOrder({
        jobs: [
          {
            ...makeSampleOrder().jobs[0],
            paperOrientation: "auto",
          },
        ],
      }),
      "Photocopy 115",
    );
    expect(withAuto).toContain("Theo tệp");

    const withGutterAndLandscape = formatOrderSummaryText(
      makeSampleOrder({
        jobs: [
          {
            ...makeSampleOrder().jobs[0],
            paperOrientation: "landscape",
            bindingGutter: true,
          },
        ],
      }),
      "Photocopy 115",
    );
    expect(withGutterAndLandscape).toContain("Khổ ngang");
    expect(withGutterAndLandscape).toContain("Chừa lề đóng cuốn");
  });

  it("computes waiting duration and overdue warning (>15m only for active printing/queued)", () => {
    const baseMs = Date.parse("2026-12-06T03:00:00.000Z");

    expect(
      computeOrderWaitStatus(
        "2026-12-06T03:00:00.000Z",
        "queued",
        baseMs + 10 * 60_000,
      ),
    ).toEqual({
      elapsedMinutes: 10,
      label: "Chờ 10p",
      isOverdue: false,
    });

    expect(
      computeOrderWaitStatus(
        "2026-12-06T03:00:00.000Z",
        "printing",
        baseMs + 16 * 60_000,
      ),
    ).toEqual({
      elapsedMinutes: 16,
      label: "Chờ 16p",
      isOverdue: true,
    });

    expect(
      computeOrderWaitStatus(
        "2026-12-06T03:00:00.000Z",
        "ready",
        baseMs + 75 * 60_000,
      ),
    ).toEqual({
      elapsedMinutes: 75,
      label: "Chờ lấy 1g15p",
      isOverdue: false,
    });

    expect(
      computeOrderWaitStatus(
        "2026-12-06T03:00:00.000Z",
        "picked_up",
        baseMs + 30 * 60_000,
      ),
    ).toEqual({
      elapsedMinutes: 30,
      label: "",
      isOverdue: false,
    });
  });

  it("shifts business dates cleanly across month and year boundaries", () => {
    expect(shiftBusinessDateIso("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftBusinessDateIso("2026-01-01", -1)).toBe("2025-12-31");
  });

  it("exports UTF-8 BOM CSV with escaped quotes, formula guard, and summary rows", () => {
    const report: DailyReportData = {
      businessDate: "2026-12-06",
      totalOrders: 2,
      completedCount: 1,
      cancelledCount: 0,
      activeCount: 1,
      cashTotalVnd: 15000,
      vietqrTotalVnd: 0,
      grandTotalVnd: 15000,
      orders: [
        {
          id: "1",
          pickupCode: "A001",
          customerName: '=SUM(A1), "Minh"',
          status: "picked_up",
          paymentMethod: "cash",
          amountVnd: 15000,
          createdAt: "2026-12-06T01:30:00.000Z",
          closedAt: "2026-12-06T01:45:00.000Z",
        },
        {
          id: "2",
          pickupCode: "A002",
          customerName: "Lan",
          status: "queued",
          paymentMethod: "none",
          amountVnd: 5000,
          createdAt: "2026-12-06T02:00:00.000Z",
          closedAt: null,
        },
      ],
    };

    const csv = buildDailyReportCsv(report);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("Mã đơn,Khách hàng,Trạng thái,Thanh toán,Số tiền (VND)");
    // Formula prefix + RFC4180 quote escaping
    expect(csv).toContain("\"'=SUM(A1), \"\"Minh\"\"\"");
    expect(csv).toContain("08:30 06/12/2026");
    expect(csv).toContain("Tổng tiền mặt,,,,15000");
    expect(csv).toContain("TỔNG DOANH THU ĐÃ THU,,,,15000");
  });
});
