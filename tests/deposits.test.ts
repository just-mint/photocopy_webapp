import { describe, expect, it } from "vitest";
import { createInMemoryTestDb } from "@/db";
import { orders, printJobs, shopSettings } from "@/db/schema";
import { getBusinessDateVietnam } from "@/domain/pickup-code";
import { applyOperatorOrderAction } from "@/server/counter";
import { getAuthorizedOrderDetails } from "@/server/orders";
import { getDailyReport } from "@/server/owner";

describe("VietQR deposits", () => {
  it("credits the transfer once, changes only the balance and splits mixed receipts", async () => {
    const { db, client } = await createInMemoryTestDb();
    try {
      await db.update(shopSettings).set({ bankBin: "970436", bankAccountNo: "123456" });
      const base = {
        businessDate: getBusinessDateVietnam(), customerName: "QA", customerPhone: "0900000001",
        phoneLast4: "0001", accessTokenHash: "test", estimatedPriceVnd: 50000,
        orderChannel: "remote" as const,
      };
      const [order, legacy, unknown] = await db.insert(orders).values([
        { ...base, pickupCode: "#D01", status: "awaiting_deposit" },
        { ...base, pickupCode: "#D02", status: "ready", depositPaid: true },
        { ...base, pickupCode: "#D03", status: "queued" },
      ]).returning();
      const payment = async (id = order.id) => (await getAuthorizedOrderDetails(db, id))!.payment;
      const act = (action: unknown) => applyOperatorOrderAction(db, order.id, action);
      expect((await payment()).vietQrPayload).toContain("540550000");
      expect(await act({ action: "confirm_deposit", depositAmountVnd: 0 })).toMatchObject({
        ok: false,
        statusCode: 400,
        error: "Số tiền cọc thực nhận phải lớn hơn 0đ.",
      });
      const confirm = { action: "confirm_deposit", depositAmountVnd: 50000 };
      expect((await act(confirm)).ok).toBe(true);
      expect((await act(confirm)).ok).toBe(false);
      expect(await payment()).toMatchObject({ amountVnd: 0, vietQrDataUrl: null });
      await act({ action: "mark_ready", finalPriceVnd: 65000 });
      expect((await payment()).vietQrPayload).toContain("540515000");
      const pickup = { action: "mark_picked_up", paymentMethod: "cash" };
      expect((await act(pickup)).ok).toBe(false);
      expect((await act({ ...pickup, expectedDepositVnd: 50000 })).ok).toBe(true);
      expect(await payment()).toMatchObject({ amountVnd: 0, vietQrPayload: "" });
      expect(await getDailyReport(db)).toMatchObject({
        cashTotalVnd: 15000, vietqrTotalVnd: 50000, grandTotalVnd: 65000,
      });

      expect(await payment(legacy.id)).toMatchObject({ needsReview: true, vietQrPayload: "" });
      expect((await applyOperatorOrderAction(db, legacy.id, pickup)).ok).toBe(false);
      await applyOperatorOrderAction(db, legacy.id, { ...confirm, depositAmountVnd: 60000 });
      expect(await payment(legacy.id)).toMatchObject({ refundVnd: 10000, vietQrPayload: "" });
      const release = { ...pickup, expectedDepositVnd: 60000 };
      expect((await applyOperatorOrderAction(db, legacy.id, release)).ok).toBe(false);
      expect((await applyOperatorOrderAction(db, legacy.id, {
        ...release, refundConfirmedVnd: 10000,
      })).ok).toBe(true);
      expect(await getDailyReport(db)).toMatchObject({
        cashTotalVnd: 15000, vietqrTotalVnd: 100000, grandTotalVnd: 115000,
      });

      await db.insert(printJobs).values({
        orderId: unknown.id, jobKind: "office", originalFilenames: ["a.docx"],
        r2OriginalKeys: ["a.docx"], totalSizeBytes: 1, detectedPages: null, jobPriceVnd: 0,
      });
      expect(await payment(unknown.id)).toMatchObject({ pendingPrice: true, vietQrPayload: "" });
      expect((await applyOperatorOrderAction(db, unknown.id, { action: "start_printing" })).ok).toBe(false);
      const priced = await applyOperatorOrderAction(db, unknown.id, { action: "confirm_price", finalPriceVnd: 50000 });
      expect(priced).toMatchObject({ ok: true, order: { status: "awaiting_deposit" } });
      const lowered = await applyOperatorOrderAction(db, unknown.id, { action: "confirm_price", finalPriceVnd: 12000 });
      expect(lowered).toMatchObject({ ok: true, order: { status: "queued" } });
      expect((await payment(unknown.id)).vietQrPayload).toContain("540512000");
    } finally {
      await client.close();
    }
  });
});
