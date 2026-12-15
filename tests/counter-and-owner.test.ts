import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { verifyPin } from "@/auth/pin";
import { createInMemoryTestDb } from "@/db";
import { orders, shopSettings } from "@/db/schema";
import { getBusinessDateVietnam } from "@/domain/pickup-code";
import { DEFAULT_PRICING_RULES } from "@/domain/pricing";
import {
  applyOperatorOrderAction,
  getCounterQueue,
  setShopOpenStatus,
} from "@/server/counter";
import {
  getDailyReport,
  getOwnerSettings,
  updateOwnerSettings,
} from "@/server/owner";
import { buildZipBuffer } from "@/server/zip";

describe("Counter operations, Owner settings, Daily reports & ZIP", () => {
  it("runs full Operator order lifecycle, shop toggle, and rejects closed transitions", async () => {
    const { db, client } = await createInMemoryTestDb();
    try {
      const today = getBusinessDateVietnam();

      const [order1] = await db
        .insert(orders)
        .values({
          pickupCode: "#A01",
          businessDate: today,
          customerName: "Minh",
          customerPhone: "0901234567",
          phoneLast4: "4567",
          accessTokenHash: "hash1",
          status: "awaiting_deposit",
          isPriceEstimate: true,
          estimatedPriceVnd: 60000,
        })
        .returning();

      const [order2] = await db
        .insert(orders)
        .values({
          pickupCode: "#A02",
          businessDate: today,
          customerName: "Lan",
          customerPhone: "0912345678",
          phoneLast4: "5678",
          accessTokenHash: "hash2",
          status: "queued",
          isPriceEstimate: false,
          estimatedPriceVnd: 12000,
        })
        .returning();

      // Walk-in override directly from awaiting_deposit -> printing
      const r1 = await applyOperatorOrderAction(db, order1.id, {
        action: "start_printing",
        finalPriceVnd: 58000,
        operatorNote: "Khách đứng tại quầy",
      });
      expect(r1.ok).toBe(true);
      if (r1.ok) {
        expect(r1.order.status).toBe("printing");
        expect(r1.order.finalPriceVnd).toBe(58000);
        expect(r1.order.isPriceEstimate).toBe(false);
      }

      const r2 = await applyOperatorOrderAction(db, order1.id, {
        action: "mark_ready",
      });
      expect(r2.ok).toBe(true);

      const r3 = await applyOperatorOrderAction(db, order1.id, {
        action: "mark_picked_up",
        paymentMethod: "vietqr",
      });
      expect(r3.ok).toBe(true);

      // Closed order rejects any further changes
      const blocked = await applyOperatorOrderAction(db, order1.id, {
        action: "cancel",
      });
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) {
        expect(blocked.statusCode).toBe(409);
      }

      // Order 2: queued -> printing -> ready -> picked_up (cash)
      await applyOperatorOrderAction(db, order2.id, {
        action: "start_printing",
      });
      await applyOperatorOrderAction(db, order2.id, { action: "mark_ready" });
      await applyOperatorOrderAction(db, order2.id, {
        action: "mark_picked_up",
        paymentMethod: "cash",
      });

      const isOpenAfter = await setShopOpenStatus(db, false);
      expect(isOpenAfter).toBe(false);

      const queue = await getCounterQueue(db);
      expect(queue.isOpen).toBe(false);
      expect(queue.activeOrders).toHaveLength(0);
      expect(queue.closedTodayOrders).toHaveLength(2);

      const report = await getDailyReport(db, today);
      expect(report.completedCount).toBe(2);
      expect(report.vietqrTotalVnd).toBe(58000);
      expect(report.cashTotalVnd).toBe(12000);
      expect(report.grandTotalVnd).toBe(70000);

      // A pre-order placed yesterday still belongs in today's closed tab.
      const yesterday = getBusinessDateVietnam(new Date(Date.now() - 86_400_000));
      await db.update(orders).set({ businessDate: yesterday }).where(eq(orders.id, order1.id));
      await db.update(orders).set({
        closedAt: new Date(`${yesterday}T23:59:59+07:00`),
      }).where(eq(orders.id, order2.id));
      const closed = (await getCounterQueue(db)).closedTodayOrders;
      expect(closed.map((row) => row.id)).toEqual([order1.id]);
      expect((await getDailyReport(db, today)).grandTotalVnd).toBe(58000);
      expect((await getDailyReport(db, yesterday)).grandTotalVnd).toBe(12000);

      const [queued] = await db.insert(orders).values({
        pickupCode: "#A03", businessDate: today, status: "queued",
        customerName: "Lan", customerPhone: "0912345678", phoneLast4: "5678",
        accessTokenHash: "hash3", estimatedPriceVnd: 12000,
      }).returning();
      const competing = await Promise.all([
        applyOperatorOrderAction(db, queued.id, { action: "start_printing" }),
        applyOperatorOrderAction(db, queued.id, { action: "start_printing" }),
      ]);
      expect(competing.filter((result) => result.ok)).toHaveLength(1);
      expect(competing.find((result) => !result.ok)).toMatchObject({ statusCode: 409 });
    } finally {
      await client.close();
    }
  });

  it("updates Owner settings, pricing tiers, and rotates PINs cleanly", async () => {
    const { db, client } = await createInMemoryTestDb();
    try {
      const updated = await updateOwnerSettings(db, {
        shopName: "Photocopy Minh Gia",
        openingHoursText: "06:30 – 21:30",
        depositThresholdVnd: 80000,
        roundingUnitVnd: 500,
        bankBin: "970436",
        bankAccountNo: "0123456789",
        bankAccountName: "NGUYEN VAN MINH",
        pricingRules: DEFAULT_PRICING_RULES,
        newCounterPin: "2468",
        newOwnerPin: "13579",
      });

      expect(updated.shopName).toBe("Photocopy Minh Gia");
      expect(updated.depositThresholdVnd).toBe(80000);
      expect(updated.bankBin).toBe("970436");

      const fetched = await getOwnerSettings(db);
      expect(fetched.bankAccountNo).toBe("0123456789");

      const [settingsRow] = await db
        .select()
        .from(shopSettings)
        .where(eq(shopSettings.id, 1));
      expect(verifyPin("2468", settingsRow.counterPinHash)).toBe(true);
      expect(verifyPin("1234", settingsRow.counterPinHash)).toBe(false);
      expect(verifyPin("13579", settingsRow.ownerPinHash)).toBe(true);
    } finally {
      await client.close();
    }
  });

  it("builds valid uncompressed PKZIP buffers for multi-image downloads", () => {
    const zip = buildZipBuffer([
      { filename: "anh1.png", bytes: new TextEncoder().encode("PNG_ONE") },
      { filename: "anh1.png", bytes: new TextEncoder().encode("PNG_TWO") },
    ]);

    expect(zip[0]).toBe(0x50); // 'P'
    expect(zip[1]).toBe(0x4b); // 'K'
    expect(zip[2]).toBe(0x03);
    expect(zip[3]).toBe(0x04);

    const ascii = new TextDecoder().decode(zip);
    expect(ascii).toContain("anh1.png");
    expect(ascii).toContain("2-anh1.png");
    expect(ascii).toContain("PNG_ONE");
    expect(ascii).toContain("PNG_TWO");
  });
});
