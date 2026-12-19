import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/orders/[id]/feedback/route";
import {
  CUSTOMER_ORDERS_COOKIE,
  appendCustomerOrderCookie,
  generateOrderAccessToken,
} from "@/auth/order-access";
import { COUNTER_COOKIE_NAME, getSessionSecret, signSessionToken } from "@/auth/token-edge";
import * as dbModule from "@/db";
import { orderFeedback, orders, rateLimitBuckets } from "@/db/schema";

describe("Private post-pickup order feedback API", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("enforces customer-only pickup access, prevents duplicates, and rate-limits submissions", async () => {
    const { db, client } = await dbModule.createInMemoryTestDb();
    vi.spyOn(dbModule, "getReadyDb").mockResolvedValue({
      db,
      adapter: "pglite",
    });

    try {
      const { rawToken, tokenHash } = generateOrderAccessToken();
      const [order] = await db
        .insert(orders)
        .values({
          pickupCode: "#F01",
          businessDate: "2026-12-16",
          customerName: "Minh",
          customerPhone: "0901234567",
          phoneLast4: "4567",
          accessTokenHash: tokenHash,
          status: "queued",
          isPriceEstimate: false,
          estimatedPriceVnd: 15000,
        })
        .returning();

      const customerCookie = appendCustomerOrderCookie(undefined, order.id, rawToken);
      const counterToken = await signSessionToken("counter", 3600, getSessionSecret());
      const ctx = { params: Promise.resolve({ id: order.id }) };

      // 1. Queued order cannot be rated even by customer
      const queuedGet = await GET(
        new NextRequest(`http://localhost/api/orders/${order.id}/feedback`, {
          headers: { cookie: `${CUSTOMER_ORDERS_COOKIE}=${customerCookie}` },
        }),
        ctx,
      );
      expect(queuedGet.status).toBe(403);

      // Move order to picked_up
      await db
        .update(orders)
        .set({ status: "picked_up", closedAt: new Date() })
        .where(eq(orders.id, order.id));

      // 2. Counter staff session alone cannot view or submit feedback
      const counterGet = await GET(
        new NextRequest(`http://localhost/api/orders/${order.id}/feedback`, {
          headers: { cookie: `${COUNTER_COOKIE_NAME}=${counterToken}` },
        }),
        ctx,
      );
      expect(counterGet.status).toBe(403);

      const counterPost = await POST(
        new NextRequest(`http://localhost/api/orders/${order.id}/feedback`, {
          method: "POST",
          headers: {
            cookie: `${COUNTER_COOKIE_NAME}=${counterToken}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ stars: 5, comment: "Quầy tự đánh giá" }),
        }),
        ctx,
      );
      expect(counterPost.status).toBe(403);

      // 3. Verified customer checks status -> { submitted: false }
      const readyGet = await GET(
        new NextRequest(`http://localhost/api/orders/${order.id}/feedback`, {
          headers: { cookie: `${CUSTOMER_ORDERS_COOKIE}=${customerCookie}` },
        }),
        ctx,
      );
      expect(readyGet.status).toBe(200);
      expect(await readyGet.json()).toEqual({ submitted: false });

      // 4. Invalid star rating rejected with 400
      const badPost = await POST(
        new NextRequest(`http://localhost/api/orders/${order.id}/feedback`, {
          method: "POST",
          headers: {
            cookie: `${CUSTOMER_ORDERS_COOKIE}=${customerCookie}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ stars: 6, comment: "quá sao" }),
        }),
        ctx,
      );
      expect(badPost.status).toBe(400);

      // 5. Valid 5-star submission succeeds (201) and GET hides comment/stars
      const okPost = await POST(
        new NextRequest(`http://localhost/api/orders/${order.id}/feedback`, {
          method: "POST",
          headers: {
            cookie: `${CUSTOMER_ORDERS_COOKIE}=${customerCookie}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ stars: 5, comment: "In đẹp, nhanh!" }),
        }),
        ctx,
      );
      expect(okPost.status).toBe(201);

      const afterGet = await GET(
        new NextRequest(`http://localhost/api/orders/${order.id}/feedback`, {
          headers: { cookie: `${CUSTOMER_ORDERS_COOKIE}=${customerCookie}` },
        }),
        ctx,
      );
      expect(afterGet.status).toBe(200);
      const afterPayload = await afterGet.json();
      expect(afterPayload).toEqual({ submitted: true });
      expect(JSON.stringify(afterPayload)).not.toContain("In đẹp");

      // 6. Duplicate submission rejected with 409
      const dupPost = await POST(
        new NextRequest(`http://localhost/api/orders/${order.id}/feedback`, {
          method: "POST",
          headers: {
            cookie: `${CUSTOMER_ORDERS_COOKIE}=${customerCookie}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ stars: 1, comment: "Spam" }),
        }),
        ctx,
      );
      expect(dupPost.status).toBe(409);

      const stored = await db.select().from(orderFeedback);
      expect(stored).toHaveLength(1);
      expect(stored[0].stars).toBe(5);

      // 7. Rate-limit returns 429 after 20 submissions in 10 minutes
      const nowMs = Date.now();
      await db
        .insert(rateLimitBuckets)
        .values({
          bucketKey: "feedback-ip:127.0.0.1",
          hitTimestampsMs: Array.from({ length: 20 }, () => nowMs),
          expiresAt: new Date(nowMs + 600_000),
        })
        .onConflictDoUpdate({
          target: rateLimitBuckets.bucketKey,
          set: {
            hitTimestampsMs: Array.from({ length: 20 }, () => nowMs),
            expiresAt: new Date(nowMs + 600_000),
          },
        });

      const throttledPost = await POST(
        new NextRequest(`http://localhost/api/orders/${order.id}/feedback`, {
          method: "POST",
          headers: {
            cookie: `${CUSTOMER_ORDERS_COOKIE}=${customerCookie}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ stars: 5, comment: "Quá giới hạn" }),
        }),
        ctx,
      );
      expect(throttledPost.status).toBe(429);
      expect(throttledPost.headers.get("Retry-After")).toBeTruthy();
    } finally {
      await client.close();
    }
  });
});
