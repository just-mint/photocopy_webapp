import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createInMemoryTestDb } from "@/db";
import { customerAccounts, orders, shopSettings } from "@/db/schema";
import {
  createCustomerBugReport,
  createSupportUploadTargets,
  getCounterConversationDetail,
  getCounterSupportUnreadCounts,
  getCustomerChatThread,
  getCustomerSupportSummary,
  listCounterBugReports,
  listCounterConversations,
  listCustomerBugReports,
  sendCounterChatMessage,
  sendCustomerChatMessage,
  updateCounterBugReport,
} from "@/server/support";
import { LocalFileStorage } from "@/storage";
import { eq } from "drizzle-orm";

describe("Support chat & bug reporting services", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
    tempDirs.length = 0;
  });

  async function setupFixture() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photocopy-support-"));
    tempDirs.push(dir);
    const storage = new LocalFileStorage(dir);
    const { db, client } = await createInMemoryTestDb();

    const [cust1] = await db
      .insert(customerAccounts)
      .values({
        phone: "0901111111",
        email: "c1@example.com",
        displayName: "Nguyễn Văn A",
        passwordHash: "hash1",
      })
      .returning();

    const [cust2] = await db
      .insert(customerAccounts)
      .values({
        phone: "0902222222",
        email: "c2@example.com",
        displayName: "Trần Thị B",
        passwordHash: "hash2",
      })
      .returning();

    const [cust1Order] = await db
      .insert(orders)
      .values({
        pickupCode: "#A001",
        businessDate: "2026-12-15",
        customerName: cust1.displayName,
        customerPhone: cust1.phone,
        phoneLast4: "1111",
        accessTokenHash: "token-1",
        orderChannel: "remote",
        customerAccountId: cust1.id,
        status: "queued",
        isPriceEstimate: false,
        estimatedPriceVnd: 20000,
      })
      .returning();

    const [cust2Order] = await db
      .insert(orders)
      .values({
        pickupCode: "#A002",
        businessDate: "2026-12-15",
        customerName: cust2.displayName,
        customerPhone: cust2.phone,
        phoneLast4: "2222",
        accessTokenHash: "token-2",
        orderChannel: "remote",
        customerAccountId: cust2.id,
        status: "queued",
        isPriceEstimate: false,
        estimatedPriceVnd: 15000,
      })
      .returning();

    return { db, client, storage, cust1, cust2, cust1Order, cust2Order };
  }

  it("handles two-way chat, order context ownership, image keys, and unread counters", async () => {
    const { db, client, storage, cust1, cust2, cust1Order, cust2Order } =
      await setupFixture();

    try {
      // Presign upload for customer 1
      const uploadRes = await createSupportUploadTargets(
        storage,
        { role: "customer", customerAccountId: cust1.id },
        { files: [{ filename: "ảnh lỗi.webp", sizeBytes: 120_000 }] },
      );
      expect(uploadRes.ok).toBe(true);
      if (!uploadRes.ok) return;
      const custKey = uploadRes.data.uploads[0].key;
      expect(custKey.startsWith(`support/customer/${cust1.id}/`)).toBe(true);
      await storage.putObject(custKey, new Uint8Array([1, 2, 3]), "image/webp");

      // Customer 2 cannot use Customer 1's key
      const spoofKeyRes = await sendCustomerChatMessage(db, storage, cust2.id, {
        body: "Thử gửi key người khác",
        attachmentKeys: [custKey],
      });
      expect(spoofKeyRes.ok).toBe(false);
      if (!spoofKeyRes.ok) expect(spoofKeyRes.status).toBe(400);

      // Customer 1 cannot attach Customer 2's order
      const foreignOrderRes = await sendCustomerChatMessage(
        db,
        storage,
        cust1.id,
        {
          body: "Hỏi đơn khác",
          orderId: cust2Order.id,
        },
      );
      expect(foreignOrderRes.ok).toBe(false);
      if (!foreignOrderRes.ok) expect(foreignOrderRes.status).toBe(403);

      // Customer 1 sends valid message with own order + own image
      const msgRes = await sendCustomerChatMessage(db, storage, cust1.id, {
        body: "Cho mình hỏi đơn này in 2 mặt đúng không ạ?",
        orderId: cust1Order.id,
        attachmentKeys: [custKey],
      });
      expect(msgRes.ok).toBe(true);
      if (!msgRes.ok) return;
      expect(msgRes.data.message.orderPickupCode).toBe("#A001");
      expect(msgRes.data.message.attachmentUrls).toHaveLength(1);

      // Counter sees 1 unread chat
      const unreadBefore = await getCounterSupportUnreadCounts(db);
      expect(unreadBefore.unreadChatsCount).toBe(1);
      expect(unreadBefore.totalUnread).toBe(1);

      const convs = await listCounterConversations(db);
      expect(convs).toHaveLength(1);
      expect(convs[0].customerName).toBe("Nguyễn Văn A");
      expect(convs[0].unreadForCounter).toBe(1);

      // Counter opens conversation -> marks unreadForCounter = 0
      const detail = await getCounterConversationDetail(
        db,
        storage,
        convs[0].id,
        true,
      );
      expect(detail.ok).toBe(true);
      if (!detail.ok) return;
      expect(detail.data.recentOrders[0].pickupCode).toBe("#A001");
      expect(detail.data.messages).toHaveLength(1);

      const unreadAfterOpen = await getCounterSupportUnreadCounts(db);
      expect(unreadAfterOpen.unreadChatsCount).toBe(0);

      // Counter replies with an image
      const counterUpload = await createSupportUploadTargets(
        storage,
        { role: "counter" },
        { files: [{ filename: "mau.png", sizeBytes: 50_000 }] },
      );
      expect(counterUpload.ok).toBe(true);
      if (!counterUpload.ok) return;
      const counterKey = counterUpload.data.uploads[0].key;
      await storage.putObject(counterKey, new Uint8Array([4, 5]), "image/png");

      const replyRes = await sendCounterChatMessage(
        db,
        storage,
        convs[0].id,
        {
          body: "Dạ đúng rồi ạ, bên tiệm đã chỉnh in 2 mặt cho bạn!",
          attachmentKeys: [counterKey],
        },
      );
      expect(replyRes.ok).toBe(true);

      // Shop closed banner reflection in summary + customer unread = 1
      await db
        .update(shopSettings)
        .set({ isOpen: false })
        .where(eq(shopSettings.id, 1));

      const summary = await getCustomerSupportSummary(
        db,
        {
          id: cust1.id,
          displayName: cust1.displayName,
          phone: cust1.phone,
          email: cust1.email,
          createdAt: cust1.createdAt.toISOString(),
        },
        cust1Order.id,
      );
      expect(summary.shop.isOpen).toBe(false);
      expect(summary.unreadChatCount).toBe(1);
      expect(summary.contextOrder?.pickupCode).toBe("#A001");

      // Customer reads thread -> clears unreadChatCount
      const thread = await getCustomerChatThread(db, storage, cust1.id, true);
      expect(thread.messages).toHaveLength(2);

      const summaryAfterRead = await getCustomerSupportSummary(db, {
        id: cust1.id,
        displayName: cust1.displayName,
        phone: cust1.phone,
        email: cust1.email,
        createdAt: cust1.createdAt.toISOString(),
      });
      expect(summaryAfterRead.unreadChatCount).toBe(0);
    } finally {
      await client.close();
    }
  });

  it("handles bug report creation, counter triage, and customer unread status updates", async () => {
    const { db, client, storage, cust1 } = await setupFixture();

    try {
      const created = await createCustomerBugReport(db, storage, cust1.id, {
        title: "Nút xem trước 3D bị lag trên Safari",
        description: "Khi mở file PDF 60 trang thì khung 3D xoay chậm.",
        pagePath: "/tai-nha",
        deviceInfo: "iPhone Safari 390x844",
        attachmentKeys: [],
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      expect(created.data.bug.status).toBe("open");

      const unread1 = await getCounterSupportUnreadCounts(db);
      expect(unread1.unreadBugsCount).toBe(1);
      expect(unread1.openBugsCount).toBe(1);

      const allBugs = await listCounterBugReports(db, storage, "all");
      expect(allBugs).toHaveLength(1);
      expect(allBugs[0].pagePath).toBe("/tai-nha");

      // Counter resolves bug with reply -> clears counter unread, sets customer unread
      const updated = await updateCounterBugReport(db, storage, allBugs[0].id, {
        status: "resolved",
        shopReply: "Tiệm đã tối ưu bộ nhớ xem trước cho iOS rồi ạ!",
      });
      expect(updated.ok).toBe(true);
      if (!updated.ok) return;
      expect(updated.data.bug.status).toBe("resolved");
      expect(updated.data.bug.unreadForCounter).toBe(false);
      expect(updated.data.bug.unreadForCustomer).toBe(true);

      const summaryCust = await getCustomerSupportSummary(db, {
        id: cust1.id,
        displayName: cust1.displayName,
        phone: cust1.phone,
        email: cust1.email,
        createdAt: cust1.createdAt.toISOString(),
      });
      expect(summaryCust.unreadBugCount).toBe(1);

      // Customer views bug reports -> clears customer unreadBugCount
      const custBugs = await listCustomerBugReports(db, storage, cust1.id, true);
      expect(custBugs).toHaveLength(1);
      expect(custBugs[0].shopReply).toContain("tối ưu");

      const summaryCustAfter = await getCustomerSupportSummary(db, {
        id: cust1.id,
        displayName: cust1.displayName,
        phone: cust1.phone,
        email: cust1.email,
        createdAt: cust1.createdAt.toISOString(),
      });
      expect(summaryCustAfter.unreadBugCount).toBe(0);
    } finally {
      await client.close();
    }
  });
});
