import { describe, expect, it } from "vitest";
import {
  CUSTOMER_ORDERS_COOKIE,
  generateOrderAccessToken,
} from "@/auth/order-access";
import { createInMemoryTestDb } from "@/db";
import { eq } from "drizzle-orm";
import { signCustomerSessionToken, CUSTOMER_SESSION_COOKIE_NAME } from "@/auth/customer-session";
import { getSessionSecret } from "@/auth/token-edge";
import { customerAccounts, orders, printJobs } from "@/db/schema";
import type { OrderStatus } from "@/domain/types";
import type { CookieReader } from "@/server/order-auth";
import {
  getPickupBoardData,
  getRecentAuthorizedOrders,
} from "@/server/pickup-board";

function makeCookieReader(entries: Record<string, string>): CookieReader {
  return {
    get(name: string) {
      const value = entries[name];
      return value !== undefined ? { value } : undefined;
    },
  };
}

describe("Pickup Board queries & privacy masking", () => {
  it("groups active orders FIFO, excludes closed orders, masks private fields, and flags own orders", async () => {
    const { db, client } = await createInMemoryTestDb();
    try {
      const tok1 = generateOrderAccessToken();
      const tok2 = generateOrderAccessToken();
      const tok3 = generateOrderAccessToken();
      const tok4 = generateOrderAccessToken();
      const tok5 = generateOrderAccessToken();
      const tok6 = generateOrderAccessToken();

      const specs: Array<{
        pickupCode: string;
        name: string;
        phone: string;
        status: OrderStatus;
        tokenHash: string;
        createdAt: Date;
      }> = [
        {
          pickupCode: "#A01",
          name: "Nguyen Van Minh Long",
          phone: "0901234567",
          status: "queued",
          tokenHash: tok1.tokenHash,
          createdAt: new Date("2026-12-06T01:00:00Z"),
        },
        {
          pickupCode: "#A02",
          name: "Lan",
          phone: "0912345678",
          status: "awaiting_deposit",
          tokenHash: tok2.tokenHash,
          createdAt: new Date("2026-12-06T01:05:00Z"),
        },
        {
          pickupCode: "#A03",
          name: "Hung",
          phone: "0923456789",
          status: "printing",
          tokenHash: tok3.tokenHash,
          createdAt: new Date("2026-12-06T01:10:00Z"),
        },
        {
          pickupCode: "#A04",
          name: "Thao",
          phone: "0934567890",
          status: "ready",
          tokenHash: tok4.tokenHash,
          createdAt: new Date("2026-12-06T01:15:00Z"),
        },
        {
          pickupCode: "#A05",
          name: "DoneOrder",
          phone: "0945678901",
          status: "picked_up",
          tokenHash: tok5.tokenHash,
          createdAt: new Date("2026-12-06T01:20:00Z"),
        },
        {
          pickupCode: "#A06",
          name: "CancelledOrder",
          phone: "0956789012",
          status: "cancelled",
          tokenHash: tok6.tokenHash,
          createdAt: new Date("2026-12-06T01:25:00Z"),
        },
      ];

      const insertedIds: string[] = [];
      for (const spec of specs) {
        const [row] = await db
          .insert(orders)
          .values({
            pickupCode: spec.pickupCode,
            businessDate: "2026-12-06",
            customerName: spec.name,
            customerPhone: spec.phone,
            phoneLast4: spec.phone.slice(-4),
            accessTokenHash: spec.tokenHash,
            status: spec.status,
            isPriceEstimate: false,
            estimatedPriceVnd: 25000,
            operatorNote: "Secret operator note",
            createdAt: spec.createdAt,
          })
          .returning({ id: orders.id });

        insertedIds.push(row.id);

        await db.insert(printJobs).values({
          orderId: row.id,
          sortOrder: 0,
          jobKind: "pdf",
          originalFilenames: [`secret_file_${spec.pickupCode}.pdf`],
          r2OriginalKeys: [`uploads/secret_${spec.pickupCode}.pdf`],
          totalSizeBytes: 12345,
          detectedPages: 10,
          copies: 1,
          jobPriceVnd: 25000,
        });
      }

      const publicBoard = await getPickupBoardData(db);
      expect(publicBoard.isOpen).toBe(true);
      expect(publicBoard.ready.map((i) => i.pickupCode)).toEqual(["#A04"]);
      expect(publicBoard.inProgress.map((i) => i.pickupCode)).toEqual([
        "#A01",
        "#A02",
        "#A03",
      ]);
      expect(publicBoard.inProgress[0].maskedCustomerName).toBe("Nguyen Van …");
      expect(publicBoard.inProgress[0].phoneLast3).toBe("***567");
      expect(publicBoard.inProgress.every((i) => !i.isOwnOrder)).toBe(true);

      // Strict privacy leak check (exclude random UUID ids so a UUIDv4 nibble like -4567- cannot false-fail)
      const serialized = JSON.stringify({
        ...publicBoard,
        ready: publicBoard.ready.map(({ id: _id, ...rest }) => rest),
        inProgress: publicBoard.inProgress.map(({ id: _id, ...rest }) => rest),
      });
      expect(serialized).not.toContain("0901234567");
      expect(serialized).not.toContain("4567");
      expect(serialized).not.toContain("25000");
      expect(serialized).not.toContain("secret_file");
      expect(serialized).not.toContain("Secret operator note");

      // Cookie ownership check for #A01 only
      const ownCookies = makeCookieReader({
        [CUSTOMER_ORDERS_COOKIE]: `${insertedIds[0]}:${tok1.rawToken},${insertedIds[2]}:forged-token`,
      });
      const ownBoard = await getPickupBoardData(db, ownCookies);
      expect(ownBoard.inProgress[0].isOwnOrder).toBe(true);
      expect(ownBoard.inProgress[1].isOwnOrder).toBe(false);
      expect(ownBoard.inProgress[2].isOwnOrder).toBe(false);

      const [customer] = await db.insert(customerAccounts).values({
        displayName: "Minh", phone: "0901234567", passwordHash: "unused",
      }).returning();
      await db.update(orders).set({ customerAccountId: customer.id })
        .where(eq(orders.id, insertedIds[0]));
      const otherDevice = makeCookieReader({
        [CUSTOMER_SESSION_COOKIE_NAME]: await signCustomerSessionToken(customer.id, getSessionSecret()),
      });
      const board = await getPickupBoardData(db, otherDevice);
      expect(board.inProgress.map((item) => item.isOwnOrder)).toEqual([true, false, false]);
      expect(JSON.stringify(board)).not.toContain(customer.id);

      // Recent authorized orders ignores forged token, includes valid closed/active own orders
      const recent = await getRecentAuthorizedOrders(
        db,
        makeCookieReader({
          [CUSTOMER_ORDERS_COOKIE]: `${insertedIds[0]}:${tok1.rawToken},${insertedIds[4]}:${tok5.rawToken},${insertedIds[2]}:forged-token`,
        }),
      );
      expect(recent.map((r) => r.pickupCode)).toEqual(["#A05", "#A01"]);
    } finally {
      await client.close();
    }
  });
});
