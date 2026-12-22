import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createInMemoryTestDb } from "@/db";
import { ensureDatabaseReady } from "@/db/bootstrap";
import {
  customerAccounts,
  supportConversations,
  supportMessages,
} from "@/db/schema";
import {
  computeAdaptiveChatPollDelayMs,
  createSupportDraftTracker,
  mergeMessagesBySeq,
} from "@/domain/support-sync";
import {
  sendCounterChatMessage,
  sendCustomerChatMessage,
  syncCounterSupport,
  syncCustomerChat,
} from "@/server/support";
import { LocalFileStorage } from "@/storage";

describe("Realtime Support Chat Sync, Read Receipts & Idempotency", () => {
  it("merges messages by seq without duplicates and computes adaptive poll delays", () => {
    const merged = mergeMessagesBySeq(
      [
        { id: "m1", seq: 1, createdAt: "2026-12-22T01:00:00.000Z" },
        // Optimistically rendered send response (seq 3) before seq 2 arrived from delta sync
        { id: "m3", seq: 3, createdAt: "2026-12-22T01:00:03.000Z" },
      ],
      [
        { id: "m2", seq: 2, createdAt: "2026-12-22T01:00:02.000Z" },
        { id: "m3", seq: 3, createdAt: "2026-12-22T01:00:03.000Z" },
      ],
    );
    expect(merged.map((m) => `${m.id}:${m.seq}`)).toEqual([
      "m1:1",
      "m2:2",
      "m3:3",
    ]);

    const now = 1_000_000;
    expect(
      computeAdaptiveChatPollDelayMs({
        isOpen: true,
        lastActivityMs: now - 10_000,
        consecutiveErrors: 0,
        nowMs: now,
      }),
    ).toBe(1200);
    expect(
      computeAdaptiveChatPollDelayMs({
        isOpen: true,
        lastActivityMs: now - 60_000,
        consecutiveErrors: 0,
        nowMs: now,
      }),
    ).toBe(3000);
    expect(
      computeAdaptiveChatPollDelayMs({
        isOpen: true,
        lastActivityMs: now - 180_000,
        consecutiveErrors: 0,
        nowMs: now,
      }),
    ).toBe(6000);
    expect(
      computeAdaptiveChatPollDelayMs({
        isOpen: false,
        lastActivityMs: now,
        consecutiveErrors: 0,
        nowMs: now,
      }),
    ).toBe(20_000);
    expect(
      computeAdaptiveChatPollDelayMs({
        isOpen: true,
        lastActivityMs: now,
        consecutiveErrors: 3,
        nowMs: now,
      }),
    ).toBe(6000);
  });

  it("allocates monotonic per-conversation seq, preserves concurrent unread on send/ack, enforces idempotency, and syncs deltas atomically", async () => {
    const { db, client } = await createInMemoryTestDb();
    const storage = new LocalFileStorage();
    try {
      const [customer] = await db
        .insert(customerAccounts)
        .values({
          phone: "0901112223",
          displayName: "Lan",
          passwordHash: "hash",
        })
        .returning();

      const publicAccount = {
        id: customer.id,
        phone: customer.phone,
        email: customer.email,
        displayName: customer.displayName,
        createdAt: customer.createdAt.toISOString(),
      };

      // 1. Customer sends message #1 with clientMessageId
      const s1 = await sendCustomerChatMessage(db, storage, customer.id, {
        body: "Em muon in A3",
        clientMessageId: "cust-msg-1",
      });
      expect(s1.ok).toBe(true);
      if (!s1.ok) return;
      expect(s1.data.message.seq).toBe(1);
      expect(s1.data.duplicate).toBe(false);
      const convId = s1.data.conversationId;

      // Exact duplicate retry returns existing message without incrementing seq or unread
      const s1Dup = await sendCustomerChatMessage(db, storage, customer.id, {
        body: "Em muon in A3",
        clientMessageId: "cust-msg-1",
      });
      expect(s1Dup.ok).toBe(true);
      if (!s1Dup.ok) return;
      expect(s1Dup.data.duplicate).toBe(true);
      expect(s1Dup.data.message.id).toBe(s1.data.message.id);
      expect(s1Dup.data.message.seq).toBe(1);

      // Same clientMessageId with different payload is rejected (409)
      const s1Conflict = await sendCustomerChatMessage(
        db,
        storage,
        customer.id,
        {
          body: "Noi dung khac",
          clientMessageId: "cust-msg-1",
        },
      );
      expect(s1Conflict.ok).toBe(false);
      if (!s1Conflict.ok) {
        expect(s1Conflict.status).toBe(409);
      }

      // 2. Counter sync loads initial thread & sees unread=1 before ack
      const cSync1 = await syncCounterSupport(db, storage, {
        selectedConvId: convId,
        fullDetail: true,
      });
      expect(cSync1.ok).toBe(true);
      if (!cSync1.ok) return;
      expect(cSync1.data.unread.unreadChatsCount).toBe(1);
      expect(cSync1.data.selectedDetail?.nextCursor).toBe(1);
      expect(cSync1.data.selectedDetail?.messages).toHaveLength(1);

      // 3. Counter acknowledges seq=1 in the SAME unified sync -> unread immediately becomes 0 in response!
      const cSyncAck = await syncCounterSupport(db, storage, {
        selectedConvId: convId,
        afterSeq: 1,
        ackSeq: 1,
      });
      expect(cSyncAck.ok).toBe(true);
      if (!cSyncAck.ok) return;
      expect(cSyncAck.data.unread.unreadChatsCount).toBe(0);
      expect(cSyncAck.data.conversations[0].unreadForCounter).toBe(0);
      expect(cSyncAck.data.selectedDetail?.messages).toHaveLength(0);
      expect(cSyncAck.data.selectedDetail?.acknowledgedSeq).toBe(1);

      // 4. Counter sends 2 replies (seq 2, seq 3)
      const r1 = await sendCounterChatMessage(db, storage, convId, {
        body: "Da tiem co A3 nha em",
        clientMessageId: "ctr-msg-1",
        ackSeq: 1,
      });
      const r2 = await sendCounterChatMessage(db, storage, convId, {
        body: "Em gui file di",
        clientMessageId: "ctr-msg-2",
        ackSeq: 1,
      });
      expect(r1.ok && r2.ok).toBe(true);
      if (!r1.ok || !r2.ok) return;
      expect(r1.data.message.seq).toBe(2);
      expect(r2.data.message.seq).toBe(3);

      // 5. Customer sends another message WITHOUT acking seq 2 & 3 -> unreadForCustomer MUST stay 2 (never wiped!)
      const s2 = await sendCustomerChatMessage(db, storage, customer.id, {
        body: "Em gui lien day",
        clientMessageId: "cust-msg-2",
      });
      expect(s2.ok).toBe(true);
      if (!s2.ok) return;
      expect(s2.data.message.seq).toBe(4);

      const custCheckBeforeAck = await syncCustomerChat(
        db,
        storage,
        publicAccount,
        { afterSeq: 1 },
      );
      expect(custCheckBeforeAck.ok).toBe(true);
      if (!custCheckBeforeAck.ok) return;
      expect(custCheckBeforeAck.data.messages.map((m) => m.seq)).toEqual([
        2, 3, 4,
      ]);
      expect(custCheckBeforeAck.data.summary.unreadChatCount).toBe(2);
      expect(custCheckBeforeAck.data.nextCursor).toBe(4);

      // 6. Future ackSeq (> lastMessageSeq) is rejected with 400
      const futureAck = await syncCustomerChat(db, storage, publicAccount, {
        afterSeq: 4,
        ackSeq: 99,
      });
      expect(futureAck.ok).toBe(false);
      if (!futureAck.ok) {
        expect(futureAck.status).toBe(400);
      }

      // 7. Customer acks seq 2 only -> seq 3 still remains unread (count=1)
      const partialAck = await syncCustomerChat(db, storage, publicAccount, {
        afterSeq: 4,
        ackSeq: 2,
      });
      expect(partialAck.ok).toBe(true);
      if (!partialAck.ok) return;
      expect(partialAck.data.summary.unreadChatCount).toBe(1);

      // 8. Customer acks seq 4 -> unread becomes 0 immediately
      const fullAck = await syncCustomerChat(db, storage, publicAccount, {
        afterSeq: 4,
        ackSeq: 4,
      });
      expect(fullAck.ok).toBe(true);
      if (!fullAck.ok) return;
      expect(fullAck.data.summary.unreadChatCount).toBe(0);
    } finally {
      await client.close();
    }
  });

  it("backfills historical messages chronologically and preserves historical unread counts on migration", async () => {
    const { db, client } = await createInMemoryTestDb();
    try {
      const [customer] = await db
        .insert(customerAccounts)
        .values({
          phone: "0903334445",
          displayName: "Minh",
          passwordHash: "hash",
        })
        .returning();

      // Simulate a pre-migration conversation: 5 messages (4 from counter, 1 from customer),
      // with historical unread_for_customer = 2 (the latest 2 counter messages) and unread_for_counter = 0.
      await db.execute(sql`
        ALTER TABLE support_messages ALTER COLUMN seq DROP NOT NULL;
      `);

      const [conv] = await db
        .insert(supportConversations)
        .values({
          customerAccountId: customer.id,
          lastMessageSeq: 0,
          customerLastReadSeq: 0,
          counterLastReadSeq: 0,
          unreadForCustomer: 2,
          unreadForCounter: 0,
          lastMessagePreview: "msg5",
        })
        .returning();

      // Deliberately insert out of chronological timestamp order to verify ROW_NUMBER ordering
      await db.execute(sql`
        INSERT INTO support_messages (conversation_id, seq, sender_role, body, attachment_keys, created_at)
        VALUES
          (${conv.id}, NULL, 'counter', 'c3', '{}', '2026-12-20T10:03:00Z'),
          (${conv.id}, NULL, 'counter', 'c1', '{}', '2026-12-20T10:00:00Z'),
          (${conv.id}, NULL, 'customer', 'u1', '{}', '2026-12-20T10:01:00Z'),
          (${conv.id}, NULL, 'counter', 'c4', '{}', '2026-12-20T10:04:00Z'),
          (${conv.id}, NULL, 'counter', 'c2', '{}', '2026-12-20T10:02:00Z');
      `);

      // Re-run bootstrap migration idempotently
      await ensureDatabaseReady(db);

      const msgs = await db
        .select({ body: supportMessages.body, seq: supportMessages.seq })
        .from(supportMessages)
        .where(eq(supportMessages.conversationId, conv.id))
        .orderBy(supportMessages.seq);

      expect(msgs.map((m) => `${m.body}:${m.seq}`)).toEqual([
        "c1:1",
        "u1:2",
        "c2:3",
        "c3:4",
        "c4:5",
      ]);

      const [migratedConv] = await db
        .select()
        .from(supportConversations)
        .where(eq(supportConversations.id, conv.id))
        .limit(1);

      expect(Number(migratedConv.lastMessageSeq)).toBe(5);
      // Latest 2 counter messages are seq 4 and 5 -> customerLastReadSeq = 3, unreadForCustomer = 2 (not 4!)
      expect(Number(migratedConv.customerLastReadSeq)).toBe(3);
      expect(migratedConv.unreadForCustomer).toBe(2);
      // Historical unread_for_counter was 0 -> counterLastReadSeq = 5, unreadForCounter = 0
      expect(Number(migratedConv.counterLastReadSeq)).toBe(5);
      expect(migratedConv.unreadForCounter).toBe(0);
    } finally {
      await client.close();
    }
  });

  it("paginates forward from read receipt when >100 unread messages exist for either role", async () => {
    const { db, client } = await createInMemoryTestDb();
    const storage = new LocalFileStorage();
    try {
      const [customer] = await db
        .insert(customerAccounts)
        .values({
          phone: "0905556667",
          displayName: "Hoa",
          passwordHash: "hash",
        })
        .returning();

      const publicAccount = {
        id: customer.id,
        phone: customer.phone,
        email: customer.email,
        displayName: customer.displayName,
        createdAt: customer.createdAt.toISOString(),
      };

      const [conv] = await db
        .insert(supportConversations)
        .values({
          customerAccountId: customer.id,
          lastMessageSeq: 101,
          customerLastReadSeq: 0,
          counterLastReadSeq: 0,
          unreadForCustomer: 101,
          unreadForCounter: 101,
          lastMessagePreview: "msg-101",
        })
        .returning();

      const rows = Array.from({ length: 101 }, (_, idx) => ({
        conversationId: conv.id,
        seq: idx + 1,
        senderRole: (idx % 2 === 0 ? "counter" : "customer") as
          | "counter"
          | "customer",
        body: `msg-${idx + 1}`,
        attachmentKeys: [] as string[],
      }));
      await db.insert(supportMessages).values(rows);

      // Customer initial sync: gets 1..100 with hasMore=true, never skipping seq 1
      const custPage1 = await syncCustomerChat(db, storage, publicAccount, {});
      expect(custPage1.ok).toBe(true);
      if (!custPage1.ok) return;
      expect(custPage1.data.hasMore).toBe(true);
      expect(custPage1.data.messages).toHaveLength(100);
      expect(custPage1.data.messages[0].seq).toBe(1);
      expect(custPage1.data.nextCursor).toBe(100);

      const custPage2 = await syncCustomerChat(db, storage, publicAccount, {
        afterSeq: custPage1.data.nextCursor,
      });
      expect(custPage2.ok).toBe(true);
      if (!custPage2.ok) return;
      expect(custPage2.data.hasMore).toBe(false);
      expect(custPage2.data.messages.map((m) => m.seq)).toEqual([101]);
      expect(custPage2.data.nextCursor).toBe(101);

      // Counter initial sync: also gets 1..100 with hasMore=true, then 101
      const ctrPage1 = await syncCounterSupport(db, storage, {
        selectedConvId: conv.id,
        fullDetail: true,
      });
      expect(ctrPage1.ok).toBe(true);
      if (!ctrPage1.ok) return;
      expect(ctrPage1.data.selectedDetail?.hasMore).toBe(true);
      expect(ctrPage1.data.selectedDetail?.messages[0].seq).toBe(1);
      expect(ctrPage1.data.selectedDetail?.nextCursor).toBe(100);

      const ctrPage2 = await syncCounterSupport(db, storage, {
        selectedConvId: conv.id,
        afterSeq: 100,
      });
      expect(ctrPage2.ok).toBe(true);
      if (!ctrPage2.ok) return;
      expect(ctrPage2.data.selectedDetail?.hasMore).toBe(false);
      expect(ctrPage2.data.selectedDetail?.messages.map((m) => m.seq)).toEqual([
        101,
      ]);
    } finally {
      await client.close();
    }
  });

  it("maintains strict draft idempotency across retries, mid-flight edits, file/order changes, and intentional repeats", () => {
    let seq = 0;
    const makeId = () => `cid-${++seq}`;

    const customerTracker = createSupportDraftTracker(makeId);
    const fileA = { name: "bill.png", size: 1024 };
    const fileB = { name: "bill.png", size: 1024 }; // Distinct File object with same name & size

    // 1. First send attempt + upload cache
    const first = customerTracker.resolveForSend({
      body: "  In giúp em 2 bản  ",
      files: [fileA],
      orderId: "order-1",
    });
    expect(first.clientMessageId).toBe("cid-1");
    expect(first.cachedUploadKeys).toBeNull();
    customerTracker.cacheUploadKeys(first.clientMessageId, ["support/k1.png"]);

    // 2. Network drop -> exact retry of unchanged draft reuses ID + uploaded keys
    const retry = customerTracker.resolveForSend({
      body: "In giúp em 2 bản",
      files: [fileA],
      orderId: "order-1",
    });
    expect(retry.clientMessageId).toBe("cid-1");
    expect(retry.cachedUploadKeys).toEqual(["support/k1.png"]);

    // 3. User edits text mid-flight (or after failed send) -> rotates ID AND drops cached upload keys
    const edited = customerTracker.resolveForSend({
      body: "In giúp em 3 bản",
      files: [fileA],
      orderId: "order-1",
    });
    expect(edited.clientMessageId).toBe("cid-2");
    expect(edited.cachedUploadKeys).toBeNull();
    customerTracker.cacheUploadKeys(edited.clientMessageId, ["support/k2.png"]);

    // 4. Late response from cid-1 arrives AFTER cid-2 started -> must NOT wipe cid-2 or its upload cache
    customerTracker.markSent("cid-1");
    const retryEdited = customerTracker.resolveForSend({
      body: "In giúp em 3 bản",
      files: [fileA],
      orderId: "order-1",
    });
    expect(retryEdited.clientMessageId).toBe("cid-2");
    expect(retryEdited.cachedUploadKeys).toEqual(["support/k2.png"]);

    // 5. Toggling orderId rotates ID & drops upload cache
    const untagged = customerTracker.resolveForSend({
      body: "In giúp em 3 bản",
      files: [fileA],
      orderId: null,
    });
    expect(untagged.clientMessageId).toBe("cid-3");
    expect(untagged.cachedUploadKeys).toBeNull();

    // 6. Replacing with a distinct File instance (same name/size) or changing file order rotates ID
    const replacedFile = customerTracker.resolveForSend({
      body: "In giúp em 3 bản",
      files: [fileB],
      orderId: null,
    });
    expect(replacedFile.clientMessageId).toBe("cid-4");

    const orderedAB = customerTracker.resolveForSend({
      body: "2 ảnh",
      files: [fileA, fileB],
    });
    const orderedBA = customerTracker.resolveForSend({
      body: "2 ảnh",
      files: [fileB, fileA],
    });
    expect(orderedAB.clientMessageId).toBe("cid-5");
    expect(orderedBA.clientMessageId).toBe("cid-6");

    // 7. After markSent, intentionally typing the exact same text again allocates a brand-new ID
    customerTracker.markSent(orderedBA.clientMessageId);
    const repeatIntentional = customerTracker.resolveForSend({
      body: "2 ảnh",
      files: [fileB, fileA],
    });
    expect(repeatIntentional.clientMessageId).toBe("cid-7");

    // 8. Per-conversation isolation on counter side
    const convATracker = createSupportDraftTracker(makeId);
    const convBTracker = createSupportDraftTracker(makeId);
    const convASend = convATracker.resolveForSend({ body: "Dạ vâng", files: [] });
    const convBSend = convBTracker.resolveForSend({ body: "Dạ vâng", files: [] });
    expect(convASend.clientMessageId).not.toBe(convBSend.clientMessageId);
    convATracker.markSent(convASend.clientMessageId);
    expect(
      convBTracker.resolveForSend({ body: "Dạ vâng", files: [] }).clientMessageId,
    ).toBe(convBSend.clientMessageId);
  });
});
