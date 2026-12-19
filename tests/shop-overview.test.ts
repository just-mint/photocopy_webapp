import { describe, expect, it } from "vitest";
import { createInMemoryTestDb } from "@/db";
import { orders, printJobs, submissionFailures } from "@/db/schema";
import { shiftBusinessDateIso } from "@/domain/counter-tools";
import { getBusinessDateVietnam } from "@/domain/pickup-code";
import { shopOverview } from "@/server/shop-overview";

describe("Owner 7-day shopOverview dashboard query", () => {
  it("computes daily placed/completed/cancelled/failures/revenue, top print combos, and unpurged bytes", async () => {
    const { db, client } = await createInMemoryTestDb();
    const today = getBusinessDateVietnam();
    const yesterday = shiftBusinessDateIso(today, -1);

    try {
      const todayMidday = new Date(`${today}T12:00:00+07:00`);
      const yesterdayEvening = new Date(`${yesterday}T20:00:00+07:00`);

      const [pickedUpToday] = await db
        .insert(orders)
        .values({
          pickupCode: "#A01",
          businessDate: yesterday,
          customerName: "Minh",
          customerPhone: "0901111111",
          phoneLast4: "1111",
          accessTokenHash: "h1",
          status: "picked_up",
          paymentMethod: "vietqr",
          isPriceEstimate: false,
          estimatedPriceVnd: 20000,
          finalPriceVnd: 22000,
          closedAt: todayMidday,
          filesPurgedAt: null,
        })
        .returning();

      const [cancelledYesterday] = await db
        .insert(orders)
        .values({
          pickupCode: "#A02",
          businessDate: yesterday,
          customerName: "Lan",
          customerPhone: "0902222222",
          phoneLast4: "2222",
          accessTokenHash: "h2",
          status: "cancelled",
          paymentMethod: "none",
          isPriceEstimate: false,
          estimatedPriceVnd: 10000,
          closedAt: yesterdayEvening,
          filesPurgedAt: yesterdayEvening,
        })
        .returning();

      await db.insert(printJobs).values([
        {
          orderId: pickedUpToday.id,
          sortOrder: 0,
          jobKind: "pdf",
          originalFilenames: ["a.pdf"],
          r2OriginalKeys: ["uploads/a.pdf"],
          r2PrintPdfKey: "uploads/a.pdf",
          totalSizeBytes: 1_500_000,
          detectedPages: 10,
          paperSize: "A4",
          colorMode: "bw",
          sides: "duplex",
          jobPriceVnd: 22000,
        },
        {
          orderId: cancelledYesterday.id,
          sortOrder: 0,
          jobKind: "pdf",
          originalFilenames: ["b.pdf"],
          r2OriginalKeys: ["uploads/b.pdf"],
          r2PrintPdfKey: "uploads/b.pdf",
          totalSizeBytes: 9_000_000,
          detectedPages: 5,
          paperSize: "A3",
          colorMode: "color",
          sides: "simplex",
          jobPriceVnd: 10000,
        },
      ]);

      await db.insert(submissionFailures).values({
        day: today,
        attempts: 3,
      });

      const overview = await shopOverview(db);
      expect(overview.days).toHaveLength(7);

      const todayRow = overview.days.find((d) => d.day === today);
      const yesterdayRow = overview.days.find((d) => d.day === yesterday);
      expect(todayRow).toBeDefined();
      expect(yesterdayRow).toBeDefined();

      // Order placed yesterday & picked up today counts in yesterday's placed and today's completed/revenue
      expect(todayRow?.placed).toBe(0);
      expect(todayRow?.completed).toBe(1);
      expect(Number(todayRow?.revenue)).toBe(22000);
      expect(todayRow?.failures).toBe(3);

      expect(yesterdayRow?.placed).toBe(2);
      expect(yesterdayRow?.cancelled).toBe(1);

      // Cancelled orders are excluded from popular print combos
      expect(overview.popular).toEqual([
        { paper_size: "A4", color_mode: "bw", sides: "duplex", jobs: 1 },
      ]);

      // Only unpurged orders contribute to retained source bytes
      expect(overview.bytes).toBe(1_500_000);
    } finally {
      await client.close();
    }
  });
});
