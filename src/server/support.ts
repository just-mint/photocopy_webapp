import crypto from "node:crypto";
import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db/bootstrap";
import {
  bugReports,
  customerAccounts,
  orders,
  shopSettings,
  supportConversations,
  supportMessages,
} from "@/db/schema";
import { sanitizeFilename } from "@/domain/files";
import { getBusinessDateVietnam } from "@/domain/pickup-code";
import type {
  BugReportStatus,
  OrderStatus,
  SupportSenderRole,
} from "@/domain/types";
import type { PublicCustomerAccount } from "@/server/customer-auth";
import type { FileStorage } from "@/storage";

export const MAX_SUPPORT_ATTACHMENTS = 3;
export const MAX_SUPPORT_IMAGE_BYTES = 1_500_000;

export const SUPPORT_IMAGE_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

const uuidSchema = z.string().uuid();

const presignSupportFilesSchema = z.object({
  files: z
    .array(
      z.object({
        filename: z.string().trim().min(1).max(255),
        sizeBytes: z
          .number()
          .int()
          .min(1, "Ảnh rỗng không thể tải lên.")
          .max(MAX_SUPPORT_IMAGE_BYTES, "Mỗi ảnh hỗ trợ tối đa 1.5 MB."),
      }),
    )
    .min(1, "Vui lòng chọn ít nhất 1 ảnh.")
    .max(
      MAX_SUPPORT_ATTACHMENTS,
      `Tối đa ${MAX_SUPPORT_ATTACHMENTS} ảnh mỗi lần gửi.`,
    ),
});

const sendChatMessageSchema = z.object({
  body: z.string().trim().max(2000, "Tin nhắn tối đa 2000 ký tự.").default(""),
  orderId: z.string().uuid().optional().nullable(),
  attachmentKeys: z
    .array(z.string().trim().min(1).max(400))
    .max(
      MAX_SUPPORT_ATTACHMENTS,
      `Tối đa ${MAX_SUPPORT_ATTACHMENTS} ảnh mỗi lần gửi.`,
    )
    .default([]),
  clientMessageId: z.string().trim().min(4).max(80).optional().nullable(),
  ackSeq: z.number().int().min(0).optional(),
});

const customerChatSyncSchema = z.object({
  afterSeq: z.number().int().min(0).optional(),
  ackSeq: z.number().int().min(0).optional(),
  orderId: z.string().uuid().optional().nullable(),
});

const counterSupportSyncSchema = z.object({
  selectedConvId: z.string().uuid().optional().nullable(),
  afterSeq: z.number().int().min(0).optional(),
  ackSeq: z.number().int().min(0).optional(),
  fullDetail: z.boolean().optional().default(false),
  includeBugs: z.boolean().optional().default(false),
});

const createBugReportSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, "Vui lòng nhập tiêu đề lỗi (ít nhất 3 ký tự).")
    .max(120, "Tiêu đề lỗi tối đa 120 ký tự."),
  description: z
    .string()
    .trim()
    .min(5, "Vui lòng mô tả chi tiết lỗi (ít nhất 5 ký tự).")
    .max(2500, "Mô tả lỗi tối đa 2500 ký tự."),
  pagePath: z.string().trim().min(1).max(300).default("/"),
  deviceInfo: z.string().trim().max(400).default(""),
  attachmentKeys: z
    .array(z.string().trim().min(1).max(400))
    .max(
      MAX_SUPPORT_ATTACHMENTS,
      `Tối đa ${MAX_SUPPORT_ATTACHMENTS} ảnh chụp màn hình.`,
    )
    .default([]),
});

const updateBugReportSchema = z
  .object({
    status: z.enum(["open", "in_progress", "resolved"]).optional(),
    shopReply: z
      .string()
      .trim()
      .max(2000, "Phản hồi tối đa 2000 ký tự.")
      .optional()
      .nullable(),
    markReadOnly: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.status !== undefined ||
      v.shopReply !== undefined ||
      v.markReadOnly === true,
    { message: "Cần cập nhật trạng thái hoặc nội dung phản hồi." },
  );

export type SupportServiceResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string };

export interface SupportUploadTargetItem {
  key: string;
  uploadUrl: string;
  method: "PUT";
  contentType: string;
}

export interface SupportMessageItem {
  id: string;
  seq: number;
  senderRole: SupportSenderRole;
  body: string;
  orderId: string | null;
  orderPickupCode: string | null;
  attachmentUrls: string[];
  attachmentsPurged: boolean;
  createdAt: string;
}

export interface CustomerChatSyncResult {
  conversationId: string | null;
  messages: SupportMessageItem[];
  isDelta: boolean;
  nextCursor: number;
  latestSeq: number;
  acknowledgedSeq: number;
  hasMore: boolean;
  summary: CustomerSupportSummary;
}

export interface CounterSelectedConversationSync {
  conversation: CounterConversationSummaryItem;
  customer?: {
    id: string;
    displayName: string;
    phone: string;
    email: string | null;
  };
  recentOrders?: Array<{
    id: string;
    pickupCode: string;
    status: OrderStatus;
    createdAt: string;
  }>;
  messages: SupportMessageItem[];
  isDelta: boolean;
  nextCursor: number;
  latestSeq: number;
  acknowledgedSeq: number;
  hasMore: boolean;
}

export interface CounterSupportSyncResult {
  unread: CounterSupportUnreadCounts;
  conversations: CounterConversationSummaryItem[];
  selectedDetail: CounterSelectedConversationSync | null;
  bugs?: CounterBugReportItem[];
}

export interface CustomerSupportSummary {
  shop: {
    shopName: string;
    isOpen: boolean;
    openingHoursText: string;
  };
  customer: {
    id: string;
    displayName: string;
    phone: string;
  };
  unreadChatCount: number;
  unreadBugCount: number;
  totalUnreadCount: number;
  contextOrder: {
    id: string;
    pickupCode: string;
  } | null;
}

export interface CustomerBugReportItem {
  id: string;
  title: string;
  description: string;
  pagePath: string;
  deviceInfo: string;
  attachmentUrls: string[];
  attachmentsPurged: boolean;
  status: BugReportStatus;
  shopReply: string | null;
  unreadForCustomer: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CounterSupportUnreadCounts {
  unreadChatsCount: number;
  unreadBugsCount: number;
  openBugsCount: number;
  totalUnread: number;
}

export interface CounterConversationSummaryItem {
  id: string;
  customerAccountId: string;
  customerName: string;
  customerPhone: string;
  unreadForCounter: number;
  lastMessagePreview: string;
  lastMessageAt: string;
}

export interface CounterConversationDetail {
  conversation: CounterConversationSummaryItem;
  customer: {
    id: string;
    displayName: string;
    phone: string;
    email: string | null;
  };
  recentOrders: Array<{
    id: string;
    pickupCode: string;
    status: OrderStatus;
    createdAt: string;
  }>;
  messages: SupportMessageItem[];
}

export interface CounterBugReportItem extends CustomerBugReportItem {
  customerAccountId: string;
  customerName: string;
  customerPhone: string;
  unreadForCounter: boolean;
}

function getSupportImageExtension(filename: string): string | null {
  const trimmed = filename.trim();
  const dotIdx = trimmed.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) return null;
  const ext = trimmed.slice(dotIdx).toLowerCase();
  return ext in SUPPORT_IMAGE_TYPES ? ext : null;
}

export function isValidSupportAttachmentKey(
  key: string,
  expectedPrefix: string,
): boolean {
  if (!key || key.includes("..") || /\s/.test(key)) {
    return false;
  }
  if (!key.startsWith(expectedPrefix)) {
    return false;
  }
  return getSupportImageExtension(key) !== null;
}

function validateAttachmentKeys(
  keys: string[],
  expectedPrefix: string,
): string | null {
  for (const key of keys) {
    if (!isValidSupportAttachmentKey(key, expectedPrefix)) {
      return "Tệp ảnh đính kèm không hợp lệ hoặc không thuộc quyền sở hữu.";
    }
  }
  return null;
}

async function resolveAttachmentUrls(
  storage: FileStorage,
  keys: string[],
  purgedAt: Date | null,
): Promise<{ urls: string[]; purged: boolean }> {
  if (keys.length === 0) {
    return { urls: [], purged: false };
  }
  if (purgedAt !== null) {
    return { urls: [], purged: true };
  }
  const urls = await Promise.all(
    keys.map((key) => storage.getReadUrl(key, 3600)),
  );
  return { urls, purged: false };
}

function buildMessagePreview(body: string, attachmentCount: number): string {
  const clean = body.replace(/\s+/g, " ").trim();
  if (clean) {
    return clean.length > 90 ? `${clean.slice(0, 87)}...` : clean;
  }
  return `[${attachmentCount} hình ảnh]`;
}

function sameStringArray(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function resolveMessageItems(
  storage: FileStorage,
  rows: Array<typeof supportMessages.$inferSelect>,
): Promise<SupportMessageItem[]> {
  return Promise.all(
    rows.map(async (row) => {
      const resolved = await resolveAttachmentUrls(
        storage,
        row.attachmentKeys,
        row.attachmentsPurgedAt,
      );
      return {
        id: row.id,
        seq: Number(row.seq),
        senderRole: row.senderRole,
        body: row.body,
        orderId: row.orderId,
        orderPickupCode: row.orderPickupCode,
        attachmentUrls: resolved.urls,
        attachmentsPurged: resolved.purged,
        createdAt: row.createdAt.toISOString(),
      };
    }),
  );
}

/**
 * Monotonically advances a recipient's read receipt inside a locked conversation transaction
 * and recalculates incoming unread messages exactly. Validates 0 <= ackSeq <= lastMessageSeq.
 */
async function acknowledgeConversationReadTx(
  tx: AppDatabase,
  conversationId: string,
  role: SupportSenderRole,
  ackSeq: number,
): Promise<
  | { ok: true; acknowledgedSeq: number; unreadCount: number }
  | { ok: false; status: 400 | 404; error: string }
> {
  const [conv] = await tx
    .select()
    .from(supportConversations)
    .where(eq(supportConversations.id, conversationId))
    .for("update")
    .limit(1);

  if (!conv) {
    return { ok: false, status: 404, error: "Không tìm thấy hội thoại." };
  }

  const lastSeq = Number(conv.lastMessageSeq);
  if (ackSeq < 0 || ackSeq > lastSeq) {
    return {
      ok: false,
      status: 400,
      error: "Mốc đánh dấu đã đọc vượt quá số thứ tự tin nhắn hiện tại.",
    };
  }

  const currentRead =
    role === "customer"
      ? Number(conv.customerLastReadSeq)
      : Number(conv.counterLastReadSeq);
  const currentUnread =
    role === "customer" ? conv.unreadForCustomer : conv.unreadForCounter;

  if (ackSeq <= currentRead) {
    return {
      ok: true,
      acknowledgedSeq: currentRead,
      unreadCount: currentUnread,
    };
  }

  const incomingSender: SupportSenderRole =
    role === "customer" ? "counter" : "customer";
  const [countRow] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(supportMessages)
    .where(
      and(
        eq(supportMessages.conversationId, conv.id),
        eq(supportMessages.senderRole, incomingSender),
        gt(supportMessages.seq, ackSeq),
      ),
    );
  const unreadCount = Number(countRow?.count ?? 0);

  if (role === "customer") {
    await tx
      .update(supportConversations)
      .set({
        customerLastReadSeq: ackSeq,
        unreadForCustomer: unreadCount,
      })
      .where(eq(supportConversations.id, conv.id));
  } else {
    await tx
      .update(supportConversations)
      .set({
        counterLastReadSeq: ackSeq,
        unreadForCounter: unreadCount,
      })
      .where(eq(supportConversations.id, conv.id));
  }

  return { ok: true, acknowledgedSeq: ackSeq, unreadCount };
}

export async function createSupportUploadTargets(
  storage: FileStorage,
  actor:
    | { role: "customer"; customerAccountId: string }
    | { role: "counter" },
  rawInput: unknown,
): Promise<SupportServiceResult<{ uploads: SupportUploadTargetItem[] }>> {
  const parsed = presignSupportFilesSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? "Danh sách ảnh không hợp lệ.",
    };
  }

  const businessDate = getBusinessDateVietnam();
  const basePrefix =
    actor.role === "customer"
      ? `support/customer/${actor.customerAccountId}/${businessDate}`
      : `support/counter/${businessDate}`;

  const uploads: SupportUploadTargetItem[] = [];
  for (const file of parsed.data.files) {
    const ext = getSupportImageExtension(file.filename);
    if (!ext) {
      return {
        ok: false,
        status: 400,
        error: `Ảnh "${file.filename}" phải là định dạng JPG, PNG hoặc WEBP.`,
      };
    }
    const contentType = SUPPORT_IMAGE_TYPES[ext];
    const safeName = sanitizeFilename(file.filename);
    const key = `${basePrefix}/${crypto.randomUUID()}-${safeName}`;
    const target = await storage.createUploadTarget(key, contentType, 900);
    uploads.push({
      key: target.key,
      uploadUrl: target.uploadUrl,
      method: target.method,
      contentType,
    });
  }

  return { ok: true, data: { uploads } };
}

export async function getCustomerSupportSummary(
  db: AppDatabase,
  account: PublicCustomerAccount,
  contextOrderId?: string | null,
): Promise<CustomerSupportSummary> {
  const [[settings], [conv], unreadBugsRows] = await Promise.all([
    db
      .select({
        shopName: shopSettings.shopName,
        isOpen: shopSettings.isOpen,
        openingHoursText: shopSettings.openingHoursText,
      })
      .from(shopSettings)
      .where(eq(shopSettings.id, 1))
      .limit(1),
    db
      .select({
        unreadForCustomer: supportConversations.unreadForCustomer,
      })
      .from(supportConversations)
      .where(eq(supportConversations.customerAccountId, account.id))
      .limit(1),
    db
      .select({
        count: sql<number>`count(*)::int`,
      })
      .from(bugReports)
      .where(
        and(
          eq(bugReports.customerAccountId, account.id),
          eq(bugReports.unreadForCustomer, true),
        ),
      ),
  ]);

  let contextOrder: { id: string; pickupCode: string } | null = null;
  if (contextOrderId && uuidSchema.safeParse(contextOrderId).success) {
    const [orderRow] = await db
      .select({
        id: orders.id,
        pickupCode: orders.pickupCode,
      })
      .from(orders)
      .where(
        and(
          eq(orders.id, contextOrderId),
          eq(orders.customerAccountId, account.id),
        ),
      )
      .limit(1);
    if (orderRow) {
      contextOrder = orderRow;
    }
  }

  const unreadChatCount = conv?.unreadForCustomer ?? 0;
  const unreadBugCount = Number(unreadBugsRows[0]?.count ?? 0);

  return {
    shop: {
      shopName: settings?.shopName ?? "Photocopy 115",
      isOpen: settings?.isOpen ?? true,
      openingHoursText:
        settings?.openingHoursText ?? "07:00 – 21:00 (Thứ 2 – Chủ nhật)",
    },
    customer: {
      id: account.id,
      displayName: account.displayName,
      phone: account.phone,
    },
    unreadChatCount,
    unreadBugCount,
    totalUnreadCount: unreadChatCount + unreadBugCount,
    contextOrder,
  };
}

export async function getCustomerChatThread(
  db: AppDatabase,
  storage: FileStorage,
  customerAccountId: string,
  markRead: boolean = true,
): Promise<{ conversationId: string | null; messages: SupportMessageItem[] }> {
  const txResult = await db.transaction(async (tx) => {
    const [conv] = await tx
      .select()
      .from(supportConversations)
      .where(eq(supportConversations.customerAccountId, customerAccountId))
      .limit(1);

    if (!conv) {
      return { conversationId: null as string | null, rows: [] as Array<typeof supportMessages.$inferSelect> };
    }

    const rows = await tx
      .select()
      .from(supportMessages)
      .where(eq(supportMessages.conversationId, conv.id))
      .orderBy(desc(supportMessages.seq))
      .limit(100);

    const ordered = rows.reverse();
    const maxDeliveredSeq =
      ordered.length > 0 ? Number(ordered[ordered.length - 1].seq) : 0;

    if (markRead && maxDeliveredSeq > 0) {
      await acknowledgeConversationReadTx(
        tx as unknown as AppDatabase,
        conv.id,
        "customer",
        maxDeliveredSeq,
      );
    }

    return { conversationId: conv.id, rows: ordered };
  });

  if (!txResult.conversationId) {
    return { conversationId: null, messages: [] };
  }

  const messages = await resolveMessageItems(storage, txResult.rows);
  return { conversationId: txResult.conversationId, messages };
}

export async function syncCustomerChat(
  db: AppDatabase,
  storage: FileStorage,
  account: PublicCustomerAccount,
  rawInput: unknown,
): Promise<SupportServiceResult<CustomerChatSyncResult>> {
  const parsed = customerChatSyncSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? "Dữ liệu đồng bộ chat không hợp lệ.",
    };
  }

  const { afterSeq, ackSeq, orderId } = parsed.data;
  const isDelta = afterSeq !== undefined;

  // Phase 1: Optional write transaction to acknowledge read receipt monotonically
  if (ackSeq !== undefined && ackSeq > 0) {
    const ackError = await db.transaction(async (tx) => {
      const [conv] = await tx
        .select({ id: supportConversations.id })
        .from(supportConversations)
        .where(eq(supportConversations.customerAccountId, account.id))
        .limit(1);

      if (!conv) {
        return {
          ok: false as const,
          status: 400 as const,
          error: "Không có tin nhắn nào để đánh dấu đã đọc.",
        };
      }

      const ackRes = await acknowledgeConversationReadTx(
        tx as unknown as AppDatabase,
        conv.id,
        "customer",
        ackSeq,
      );
      return ackRes.ok ? null : ackRes;
    });

    if (ackError) {
      return ackError;
    }
  }

  // Phase 2: Consistent REPEATABLE READ READ ONLY snapshot so messages, latestSeq,
  // and summary.unreadChatCount are guaranteed consistent with each other
  const readResult = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`,
    );

    const [conv] = await tx
      .select()
      .from(supportConversations)
      .where(eq(supportConversations.customerAccountId, account.id))
      .limit(1);

    const acknowledgedSeq = conv ? Number(conv.customerLastReadSeq) : 0;
    const latestSeq = conv ? Number(conv.lastMessageSeq) : 0;
    let rows: Array<typeof supportMessages.$inferSelect> = [];
    let hasMore = false;
    let nextCursor = afterSeq ?? 0;

    if (conv) {
      if (isDelta) {
        const fetched = await tx
          .select()
          .from(supportMessages)
          .where(
            and(
              eq(supportMessages.conversationId, conv.id),
              gt(supportMessages.seq, afterSeq),
            ),
          )
          .orderBy(asc(supportMessages.seq))
          .limit(101);
        hasMore = fetched.length > 100;
        rows = hasMore ? fetched.slice(0, 100) : fetched;
        nextCursor =
          rows.length > 0 ? Number(rows[rows.length - 1].seq) : afterSeq;
      } else if (latestSeq - acknowledgedSeq > 100) {
        // Unread history spans >100 messages: paginate forward from read receipt so no unread message is skipped
        const fetched = await tx
          .select()
          .from(supportMessages)
          .where(
            and(
              eq(supportMessages.conversationId, conv.id),
              gt(supportMessages.seq, acknowledgedSeq),
            ),
          )
          .orderBy(asc(supportMessages.seq))
          .limit(101);
        hasMore = fetched.length > 100;
        rows = hasMore ? fetched.slice(0, 100) : fetched;
        nextCursor =
          rows.length > 0
            ? Number(rows[rows.length - 1].seq)
            : acknowledgedSeq;
      } else {
        const fetched = await tx
          .select()
          .from(supportMessages)
          .where(eq(supportMessages.conversationId, conv.id))
          .orderBy(desc(supportMessages.seq))
          .limit(100);
        rows = fetched.reverse();
        nextCursor = rows.length > 0 ? Number(rows[rows.length - 1].seq) : 0;
      }
    }

    const summary = await getCustomerSupportSummary(
      tx as unknown as AppDatabase,
      account,
      orderId,
    );

    return {
      conversationId: conv?.id ?? null,
      rows,
      isDelta,
      nextCursor,
      latestSeq,
      acknowledgedSeq,
      hasMore,
      summary,
    };
  });

  const messages = await resolveMessageItems(storage, readResult.rows);
  return {
    ok: true,
    data: {
      conversationId: readResult.conversationId,
      messages,
      isDelta: readResult.isDelta,
      nextCursor: readResult.nextCursor,
      latestSeq: readResult.latestSeq,
      acknowledgedSeq: readResult.acknowledgedSeq,
      hasMore: readResult.hasMore,
      summary: readResult.summary,
    },
  };
}

export async function sendCustomerChatMessage(
  db: AppDatabase,
  storage: FileStorage,
  customerAccountId: string,
  rawInput: unknown,
  now: Date = new Date(),
): Promise<
  SupportServiceResult<{
    conversationId: string;
    message: SupportMessageItem;
    duplicate?: boolean;
  }>
> {
  const parsed = sendChatMessageSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? "Dữ liệu tin nhắn không hợp lệ.",
    };
  }

  const { body, attachmentKeys, orderId, clientMessageId, ackSeq } = parsed.data;
  if (!body && attachmentKeys.length === 0) {
    return {
      ok: false,
      status: 400,
      error: "Vui lòng nhập nội dung hoặc đính kèm ít nhất 1 ảnh.",
    };
  }

  const customerPrefix = `support/customer/${customerAccountId}/`;
  const keyError = validateAttachmentKeys(attachmentKeys, customerPrefix);
  if (keyError) {
    return { ok: false, status: 400, error: keyError };
  }

  let resolvedOrderId: string | null = null;
  let resolvedPickupCode: string | null = null;
  if (orderId) {
    const [orderRow] = await db
      .select({ id: orders.id, pickupCode: orders.pickupCode })
      .from(orders)
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.customerAccountId, customerAccountId),
        ),
      )
      .limit(1);
    if (!orderRow) {
      return {
        ok: false,
        status: 403,
        error: "Đơn hàng đính kèm không thuộc tài khoản của bạn.",
      };
    }
    resolvedOrderId = orderRow.id;
    resolvedPickupCode = orderRow.pickupCode;
  }

  const preview = buildMessagePreview(body, attachmentKeys.length);

  type CustomerSendTxResult =
    | { kind: "conflict"; error: string }
    | {
        kind: "ok";
        conversationId: string;
        msg: typeof supportMessages.$inferSelect;
        duplicate: boolean;
      };

  const txResult: CustomerSendTxResult = await db.transaction(async (tx) => {
    await tx
      .insert(supportConversations)
      .values({
        customerAccountId,
        lastMessageSeq: 0,
        customerLastReadSeq: 0,
        counterLastReadSeq: 0,
        unreadForCustomer: 0,
        unreadForCounter: 0,
        lastMessagePreview: preview,
        lastMessageAt: now,
        createdAt: now,
      })
      .onConflictDoNothing({ target: supportConversations.customerAccountId });

    // Lock conversation row to serialize sequence allocation and read receipts
    const [conv] = await tx
      .select()
      .from(supportConversations)
      .where(eq(supportConversations.customerAccountId, customerAccountId))
      .for("update")
      .limit(1);

    if (!conv) {
      throw new Error("Không thể khởi tạo hội thoại hỗ trợ.");
    }

    if (clientMessageId) {
      const [existingMsg] = await tx
        .select()
        .from(supportMessages)
        .where(
          and(
            eq(supportMessages.conversationId, conv.id),
            eq(supportMessages.senderRole, "customer"),
            eq(supportMessages.clientMessageId, clientMessageId),
          ),
        )
        .limit(1);

      if (existingMsg) {
        const samePayload =
          existingMsg.body === body &&
          existingMsg.orderId === resolvedOrderId &&
          sameStringArray(existingMsg.attachmentKeys, attachmentKeys);
        if (!samePayload) {
          return {
            kind: "conflict" as const,
            error: "Mã tin nhắn bị trùng với nội dung khác.",
          };
        }
        return {
          kind: "ok" as const,
          conversationId: conv.id,
          msg: existingMsg,
          duplicate: true,
        };
      }
    }

    const prevLastSeq = Number(conv.lastMessageSeq);
    const nextSeq = prevLastSeq + 1;

    const [msg] = await tx
      .insert(supportMessages)
      .values({
        conversationId: conv.id,
        seq: nextSeq,
        clientMessageId: clientMessageId ?? null,
        senderRole: "customer",
        body,
        orderId: resolvedOrderId,
        orderPickupCode: resolvedPickupCode,
        attachmentKeys,
        attachmentsPurgedAt: attachmentKeys.length === 0 ? now : null,
        createdAt: now,
      })
      .returning();

    // Only advance sender's read receipt if explicitly acknowledged (never wipe unread incoming messages!)
    const prevCustomerRead = Number(conv.customerLastReadSeq);
    const boundedAck =
      ackSeq !== undefined && ackSeq >= 0 && ackSeq <= prevLastSeq
        ? Math.max(prevCustomerRead, ackSeq)
        : prevCustomerRead;

    const [custUnreadRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(supportMessages)
      .where(
        and(
          eq(supportMessages.conversationId, conv.id),
          eq(supportMessages.senderRole, "counter"),
          gt(supportMessages.seq, boundedAck),
        ),
      );

    await tx
      .update(supportConversations)
      .set({
        lastMessageSeq: nextSeq,
        customerLastReadSeq: boundedAck,
        unreadForCustomer: Number(custUnreadRow?.count ?? 0),
        unreadForCounter: sql`${supportConversations.unreadForCounter} + 1`,
        lastMessagePreview: preview,
        lastMessageAt: now,
      })
      .where(eq(supportConversations.id, conv.id));

    return {
      kind: "ok" as const,
      conversationId: conv.id,
      msg,
      duplicate: false,
    };
  });

  if (txResult.kind === "conflict") {
    return { ok: false, status: 409, error: txResult.error };
  }

  const [message] = await resolveMessageItems(storage, [txResult.msg]);
  return {
    ok: true,
    data: {
      conversationId: txResult.conversationId,
      message,
      duplicate: txResult.duplicate,
    },
  };
}

export async function listCustomerBugReports(
  db: AppDatabase,
  storage: FileStorage,
  customerAccountId: string,
  markRead: boolean = true,
): Promise<CustomerBugReportItem[]> {
  const rows = await db
    .select()
    .from(bugReports)
    .where(eq(bugReports.customerAccountId, customerAccountId))
    .orderBy(desc(bugReports.createdAt))
    .limit(50);

  if (markRead && rows.some((r) => r.unreadForCustomer)) {
    await db
      .update(bugReports)
      .set({ unreadForCustomer: false })
      .where(
        and(
          eq(bugReports.customerAccountId, customerAccountId),
          eq(bugReports.unreadForCustomer, true),
        ),
      );
  }

  return Promise.all(
    rows.map(async (row) => {
      const resolved = await resolveAttachmentUrls(
        storage,
        row.attachmentKeys,
        row.attachmentsPurgedAt,
      );
      return {
        id: row.id,
        title: row.title,
        description: row.description,
        pagePath: row.pagePath,
        deviceInfo: row.deviceInfo,
        attachmentUrls: resolved.urls,
        attachmentsPurged: resolved.purged,
        status: row.status,
        shopReply: row.shopReply,
        unreadForCustomer: row.unreadForCustomer,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    }),
  );
}

export async function createCustomerBugReport(
  db: AppDatabase,
  storage: FileStorage,
  customerAccountId: string,
  rawInput: unknown,
  now: Date = new Date(),
): Promise<SupportServiceResult<{ bug: CustomerBugReportItem }>> {
  const parsed = createBugReportSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? "Dữ liệu báo lỗi không hợp lệ.",
    };
  }

  const customerPrefix = `support/customer/${customerAccountId}/`;
  const keyError = validateAttachmentKeys(
    parsed.data.attachmentKeys,
    customerPrefix,
  );
  if (keyError) {
    return { ok: false, status: 400, error: keyError };
  }

  const [created] = await db
    .insert(bugReports)
    .values({
      customerAccountId,
      title: parsed.data.title,
      description: parsed.data.description,
      pagePath: parsed.data.pagePath,
      deviceInfo: parsed.data.deviceInfo,
      attachmentKeys: parsed.data.attachmentKeys,
      attachmentsPurgedAt: parsed.data.attachmentKeys.length === 0 ? now : null,
      status: "open",
      shopReply: null,
      unreadForCustomer: false,
      unreadForCounter: true,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  const resolved = await resolveAttachmentUrls(
    storage,
    created.attachmentKeys,
    created.attachmentsPurgedAt,
  );

  return {
    ok: true,
    data: {
      bug: {
        id: created.id,
        title: created.title,
        description: created.description,
        pagePath: created.pagePath,
        deviceInfo: created.deviceInfo,
        attachmentUrls: resolved.urls,
        attachmentsPurged: resolved.purged,
        status: created.status,
        shopReply: created.shopReply,
        unreadForCustomer: created.unreadForCustomer,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      },
    },
  };
}

export async function getCounterSupportUnreadCounts(
  db: AppDatabase,
): Promise<CounterSupportUnreadCounts> {
  const [[chatRow], [unreadBugRow], [openBugRow]] = await Promise.all([
    db
      .select({
        count: sql<number>`coalesce(sum(${supportConversations.unreadForCounter}), 0)::int`,
      })
      .from(supportConversations),
    db
      .select({
        count: sql<number>`count(*)::int`,
      })
      .from(bugReports)
      .where(eq(bugReports.unreadForCounter, true)),
    db
      .select({
        count: sql<number>`count(*)::int`,
      })
      .from(bugReports)
      .where(eq(bugReports.status, "open")),
  ]);

  const unreadChatsCount = Number(chatRow?.count ?? 0);
  const unreadBugsCount = Number(unreadBugRow?.count ?? 0);
  const openBugsCount = Number(openBugRow?.count ?? 0);

  return {
    unreadChatsCount,
    unreadBugsCount,
    openBugsCount,
    totalUnread: unreadChatsCount + unreadBugsCount,
  };
}

export async function listCounterConversations(
  db: AppDatabase,
): Promise<CounterConversationSummaryItem[]> {
  const rows = await db
    .select({
      id: supportConversations.id,
      customerAccountId: supportConversations.customerAccountId,
      customerName: customerAccounts.displayName,
      customerPhone: customerAccounts.phone,
      unreadForCounter: supportConversations.unreadForCounter,
      lastMessagePreview: supportConversations.lastMessagePreview,
      lastMessageAt: supportConversations.lastMessageAt,
    })
    .from(supportConversations)
    .innerJoin(
      customerAccounts,
      eq(supportConversations.customerAccountId, customerAccounts.id),
    )
    .orderBy(desc(supportConversations.lastMessageAt))
    .limit(100);

  return rows.map((row) => ({
    id: row.id,
    customerAccountId: row.customerAccountId,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    unreadForCounter: row.unreadForCounter,
    lastMessagePreview: row.lastMessagePreview,
    lastMessageAt: row.lastMessageAt.toISOString(),
  }));
}

export async function getCounterConversationDetail(
  db: AppDatabase,
  storage: FileStorage,
  conversationId: string,
  markRead: boolean = true,
): Promise<SupportServiceResult<CounterConversationDetail>> {
  if (!uuidSchema.safeParse(conversationId).success) {
    return { ok: false, status: 400, error: "Mã hội thoại không hợp lệ." };
  }

  const txResult = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        conv: supportConversations,
        customer: {
          id: customerAccounts.id,
          displayName: customerAccounts.displayName,
          phone: customerAccounts.phone,
          email: customerAccounts.email,
        },
      })
      .from(supportConversations)
      .innerJoin(
        customerAccounts,
        eq(supportConversations.customerAccountId, customerAccounts.id),
      )
      .where(eq(supportConversations.id, conversationId))
      .limit(1);

    if (!row) {
      return null;
    }

    const [msgRows, recentOrdersRows] = await Promise.all([
      tx
        .select()
        .from(supportMessages)
        .where(eq(supportMessages.conversationId, row.conv.id))
        .orderBy(desc(supportMessages.seq))
        .limit(100),
      tx
        .select({
          id: orders.id,
          pickupCode: orders.pickupCode,
          status: orders.status,
          createdAt: orders.createdAt,
        })
        .from(orders)
        .where(eq(orders.customerAccountId, row.customer.id))
        .orderBy(desc(orders.createdAt))
        .limit(5),
    ]);

    const ordered = msgRows.reverse();
    const maxDeliveredSeq =
      ordered.length > 0 ? Number(ordered[ordered.length - 1].seq) : 0;

    let unreadForCounter = row.conv.unreadForCounter;
    if (markRead && maxDeliveredSeq > 0) {
      const ackRes = await acknowledgeConversationReadTx(
        tx as unknown as AppDatabase,
        row.conv.id,
        "counter",
        maxDeliveredSeq,
      );
      if (ackRes.ok) {
        unreadForCounter = ackRes.unreadCount;
      }
    }

    return {
      row,
      ordered,
      recentOrdersRows,
      unreadForCounter,
    };
  });

  if (!txResult) {
    return { ok: false, status: 404, error: "Không tìm thấy hội thoại." };
  }

  const messages = await resolveMessageItems(storage, txResult.ordered);

  return {
    ok: true,
    data: {
      conversation: {
        id: txResult.row.conv.id,
        customerAccountId: txResult.row.conv.customerAccountId,
        customerName: txResult.row.customer.displayName,
        customerPhone: txResult.row.customer.phone,
        unreadForCounter: txResult.unreadForCounter,
        lastMessagePreview: txResult.row.conv.lastMessagePreview,
        lastMessageAt: txResult.row.conv.lastMessageAt.toISOString(),
      },
      customer: {
        id: txResult.row.customer.id,
        displayName: txResult.row.customer.displayName,
        phone: txResult.row.customer.phone,
        email: txResult.row.customer.email ?? null,
      },
      recentOrders: txResult.recentOrdersRows.map((o) => ({
        id: o.id,
        pickupCode: o.pickupCode,
        status: o.status,
        createdAt: o.createdAt.toISOString(),
      })),
      messages,
    },
  };
}

export async function syncCounterSupport(
  db: AppDatabase,
  storage: FileStorage,
  rawInput: unknown,
): Promise<SupportServiceResult<CounterSupportSyncResult>> {
  const parsed = counterSupportSyncSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error:
        parsed.error.issues[0]?.message ?? "Dữ liệu đồng bộ quầy không hợp lệ.",
    };
  }

  const { selectedConvId, afterSeq, ackSeq, fullDetail, includeBugs } =
    parsed.data;
  const isDelta = afterSeq !== undefined && !fullDetail;

  // Phase 1: Acknowledge read receipt FIRST in its own write transaction
  if (selectedConvId && ackSeq !== undefined && ackSeq > 0) {
    const ackError = await db.transaction(async (tx) => {
      const ackRes = await acknowledgeConversationReadTx(
        tx as unknown as AppDatabase,
        selectedConvId,
        "counter",
        ackSeq,
      );
      return ackRes.ok ? null : ackRes;
    });
    if (ackError) {
      return ackError;
    }
  }

  // Phase 2: Consistent REPEATABLE READ READ ONLY snapshot for unread, conversations, and messages
  const readResult = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`,
    );

    const [unread, conversations] = await Promise.all([
      getCounterSupportUnreadCounts(tx as unknown as AppDatabase),
      listCounterConversations(tx as unknown as AppDatabase),
    ]);

    let selectedRaw: {
      conv: typeof supportConversations.$inferSelect;
      customer?: {
        id: string;
        displayName: string;
        phone: string;
        email: string | null;
      };
      recentOrders?: Array<{
        id: string;
        pickupCode: string;
        status: OrderStatus;
        createdAt: string;
      }>;
      rows: Array<typeof supportMessages.$inferSelect>;
      isDelta: boolean;
      nextCursor: number;
      latestSeq: number;
      acknowledgedSeq: number;
      hasMore: boolean;
      customerName: string;
      customerPhone: string;
    } | null = null;

    if (selectedConvId) {
      const [row] = await tx
        .select({
          conv: supportConversations,
          customer: {
            id: customerAccounts.id,
            displayName: customerAccounts.displayName,
            phone: customerAccounts.phone,
            email: customerAccounts.email,
          },
        })
        .from(supportConversations)
        .innerJoin(
          customerAccounts,
          eq(supportConversations.customerAccountId, customerAccounts.id),
        )
        .where(eq(supportConversations.id, selectedConvId))
        .limit(1);

      if (row) {
        let rows: Array<typeof supportMessages.$inferSelect> = [];
        let hasMore = false;
        let nextCursor = afterSeq ?? 0;

        const convLatestSeq = Number(row.conv.lastMessageSeq);
        const convAckSeq = Number(row.conv.counterLastReadSeq);

        if (isDelta && afterSeq !== undefined) {
          const fetched = await tx
            .select()
            .from(supportMessages)
            .where(
              and(
                eq(supportMessages.conversationId, row.conv.id),
                gt(supportMessages.seq, afterSeq),
              ),
            )
            .orderBy(asc(supportMessages.seq))
            .limit(101);
          hasMore = fetched.length > 100;
          rows = hasMore ? fetched.slice(0, 100) : fetched;
          nextCursor =
            rows.length > 0 ? Number(rows[rows.length - 1].seq) : afterSeq;
        } else if (convLatestSeq - convAckSeq > 100) {
          // Unread history spans >100 messages: paginate forward from read receipt so no unread message is skipped
          const fetched = await tx
            .select()
            .from(supportMessages)
            .where(
              and(
                eq(supportMessages.conversationId, row.conv.id),
                gt(supportMessages.seq, convAckSeq),
              ),
            )
            .orderBy(asc(supportMessages.seq))
            .limit(101);
          hasMore = fetched.length > 100;
          rows = hasMore ? fetched.slice(0, 100) : fetched;
          nextCursor =
            rows.length > 0 ? Number(rows[rows.length - 1].seq) : convAckSeq;
        } else {
          const fetched = await tx
            .select()
            .from(supportMessages)
            .where(eq(supportMessages.conversationId, row.conv.id))
            .orderBy(desc(supportMessages.seq))
            .limit(100);
          rows = fetched.reverse();
          nextCursor = rows.length > 0 ? Number(rows[rows.length - 1].seq) : 0;
        }

        let recentOrders:
          | Array<{
              id: string;
              pickupCode: string;
              status: OrderStatus;
              createdAt: string;
            }>
          | undefined;

        if (!isDelta) {
          const orderRows = await tx
            .select({
              id: orders.id,
              pickupCode: orders.pickupCode,
              status: orders.status,
              createdAt: orders.createdAt,
            })
            .from(orders)
            .where(eq(orders.customerAccountId, row.customer.id))
            .orderBy(desc(orders.createdAt))
            .limit(5);
          recentOrders = orderRows.map((o) => ({
            id: o.id,
            pickupCode: o.pickupCode,
            status: o.status,
            createdAt: o.createdAt.toISOString(),
          }));
        }

        selectedRaw = {
          conv: row.conv,
          customer: !isDelta
            ? {
                id: row.customer.id,
                displayName: row.customer.displayName,
                phone: row.customer.phone,
                email: row.customer.email ?? null,
              }
            : undefined,
          recentOrders,
          rows,
          isDelta,
          nextCursor,
          latestSeq: Number(row.conv.lastMessageSeq),
          acknowledgedSeq: Number(row.conv.counterLastReadSeq),
          hasMore,
          customerName: row.customer.displayName,
          customerPhone: row.customer.phone,
        };
      }
    }

    return {
      unread,
      conversations,
      selectedRaw,
    };
  });

  let selectedDetail: CounterSelectedConversationSync | null = null;
  if (readResult.selectedRaw) {
    const messages = await resolveMessageItems(
      storage,
      readResult.selectedRaw.rows,
    );
    selectedDetail = {
      conversation: {
        id: readResult.selectedRaw.conv.id,
        customerAccountId: readResult.selectedRaw.conv.customerAccountId,
        customerName: readResult.selectedRaw.customerName,
        customerPhone: readResult.selectedRaw.customerPhone,
        unreadForCounter: readResult.selectedRaw.conv.unreadForCounter,
        lastMessagePreview: readResult.selectedRaw.conv.lastMessagePreview,
        lastMessageAt: readResult.selectedRaw.conv.lastMessageAt.toISOString(),
      },
      customer: readResult.selectedRaw.customer,
      recentOrders: readResult.selectedRaw.recentOrders,
      messages,
      isDelta: readResult.selectedRaw.isDelta,
      nextCursor: readResult.selectedRaw.nextCursor,
      latestSeq: readResult.selectedRaw.latestSeq,
      acknowledgedSeq: readResult.selectedRaw.acknowledgedSeq,
      hasMore: readResult.selectedRaw.hasMore,
    };
  }

  const bugs = includeBugs
    ? await listCounterBugReports(db, storage, "all")
    : undefined;

  return {
    ok: true,
    data: {
      unread: readResult.unread,
      conversations: readResult.conversations,
      selectedDetail,
      ...(bugs !== undefined ? { bugs } : {}),
    },
  };
}

export async function sendCounterChatMessage(
  db: AppDatabase,
  storage: FileStorage,
  conversationId: string,
  rawInput: unknown,
  now: Date = new Date(),
): Promise<
  SupportServiceResult<{
    conversationId: string;
    customerAccountId: string;
    message: SupportMessageItem;
    duplicate?: boolean;
  }>
> {
  if (!uuidSchema.safeParse(conversationId).success) {
    return { ok: false, status: 400, error: "Mã hội thoại không hợp lệ." };
  }

  const parsed = sendChatMessageSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? "Dữ liệu tin nhắn không hợp lệ.",
    };
  }

  const { body, attachmentKeys, clientMessageId, ackSeq } = parsed.data;
  if (!body && attachmentKeys.length === 0) {
    return {
      ok: false,
      status: 400,
      error: "Vui lòng nhập nội dung hoặc đính kèm ít nhất 1 ảnh.",
    };
  }

  const keyError = validateAttachmentKeys(attachmentKeys, "support/counter/");
  if (keyError) {
    return { ok: false, status: 400, error: keyError };
  }

  const preview = buildMessagePreview(body, attachmentKeys.length);

  type CounterSendTxResult =
    | { kind: "not_found" }
    | { kind: "conflict"; error: string }
    | {
        kind: "ok";
        conversationId: string;
        customerAccountId: string;
        msg: typeof supportMessages.$inferSelect;
        duplicate: boolean;
      };

  const txResult: CounterSendTxResult = await db.transaction(async (tx) => {
    const [conv] = await tx
      .select()
      .from(supportConversations)
      .where(eq(supportConversations.id, conversationId))
      .for("update")
      .limit(1);

    if (!conv) {
      return { kind: "not_found" as const };
    }

    if (clientMessageId) {
      const [existingMsg] = await tx
        .select()
        .from(supportMessages)
        .where(
          and(
            eq(supportMessages.conversationId, conv.id),
            eq(supportMessages.senderRole, "counter"),
            eq(supportMessages.clientMessageId, clientMessageId),
          ),
        )
        .limit(1);

      if (existingMsg) {
        const samePayload =
          existingMsg.body === body &&
          sameStringArray(existingMsg.attachmentKeys, attachmentKeys);
        if (!samePayload) {
          return {
            kind: "conflict" as const,
            error: "Mã tin nhắn bị trùng với nội dung khác.",
          };
        }
        return {
          kind: "ok" as const,
          conversationId: conv.id,
          customerAccountId: conv.customerAccountId,
          msg: existingMsg,
          duplicate: true,
        };
      }
    }

    const prevLastSeq = Number(conv.lastMessageSeq);
    const nextSeq = prevLastSeq + 1;

    const [msg] = await tx
      .insert(supportMessages)
      .values({
        conversationId: conv.id,
        seq: nextSeq,
        clientMessageId: clientMessageId ?? null,
        senderRole: "counter",
        body,
        orderId: null,
        orderPickupCode: null,
        attachmentKeys,
        attachmentsPurgedAt: attachmentKeys.length === 0 ? now : null,
        createdAt: now,
      })
      .returning();

    // Only advance counter's read receipt if explicitly acknowledged (never drop concurrent incoming customer messages!)
    const prevCounterRead = Number(conv.counterLastReadSeq);
    const boundedAck =
      ackSeq !== undefined && ackSeq >= 0 && ackSeq <= prevLastSeq
        ? Math.max(prevCounterRead, ackSeq)
        : prevCounterRead;

    const [counterUnreadRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(supportMessages)
      .where(
        and(
          eq(supportMessages.conversationId, conv.id),
          eq(supportMessages.senderRole, "customer"),
          gt(supportMessages.seq, boundedAck),
        ),
      );

    await tx
      .update(supportConversations)
      .set({
        lastMessageSeq: nextSeq,
        counterLastReadSeq: boundedAck,
        unreadForCounter: Number(counterUnreadRow?.count ?? 0),
        unreadForCustomer: sql`${supportConversations.unreadForCustomer} + 1`,
        lastMessagePreview: preview,
        lastMessageAt: now,
      })
      .where(eq(supportConversations.id, conv.id));

    return {
      kind: "ok" as const,
      conversationId: conv.id,
      customerAccountId: conv.customerAccountId,
      msg,
      duplicate: false,
    };
  });

  if (txResult.kind === "not_found") {
    return { ok: false, status: 404, error: "Không tìm thấy hội thoại." };
  }
  if (txResult.kind === "conflict") {
    return { ok: false, status: 409, error: txResult.error };
  }

  const [message] = await resolveMessageItems(storage, [txResult.msg]);
  return {
    ok: true,
    data: {
      conversationId: txResult.conversationId,
      customerAccountId: txResult.customerAccountId,
      message,
      duplicate: txResult.duplicate,
    },
  };
}

export async function listCounterBugReports(
  db: AppDatabase,
  storage: FileStorage,
  statusFilter: BugReportStatus | "all" = "all",
): Promise<CounterBugReportItem[]> {
  const baseQuery = db
    .select({
      bug: bugReports,
      customerName: customerAccounts.displayName,
      customerPhone: customerAccounts.phone,
    })
    .from(bugReports)
    .innerJoin(
      customerAccounts,
      eq(bugReports.customerAccountId, customerAccounts.id),
    );

  const rows =
    statusFilter === "all"
      ? await baseQuery.orderBy(desc(bugReports.createdAt)).limit(100)
      : await baseQuery
          .where(eq(bugReports.status, statusFilter))
          .orderBy(desc(bugReports.createdAt))
          .limit(100);

  return Promise.all(
    rows.map(async (row) => {
      const resolved = await resolveAttachmentUrls(
        storage,
        row.bug.attachmentKeys,
        row.bug.attachmentsPurgedAt,
      );
      return {
        id: row.bug.id,
        customerAccountId: row.bug.customerAccountId,
        customerName: row.customerName,
        customerPhone: row.customerPhone,
        title: row.bug.title,
        description: row.bug.description,
        pagePath: row.bug.pagePath,
        deviceInfo: row.bug.deviceInfo,
        attachmentUrls: resolved.urls,
        attachmentsPurged: resolved.purged,
        status: row.bug.status,
        shopReply: row.bug.shopReply,
        unreadForCustomer: row.bug.unreadForCustomer,
        unreadForCounter: row.bug.unreadForCounter,
        createdAt: row.bug.createdAt.toISOString(),
        updatedAt: row.bug.updatedAt.toISOString(),
      };
    }),
  );
}

export async function updateCounterBugReport(
  db: AppDatabase,
  storage: FileStorage,
  bugId: string,
  rawInput: unknown,
  now: Date = new Date(),
): Promise<SupportServiceResult<{ bug: CounterBugReportItem }>> {
  if (!uuidSchema.safeParse(bugId).success) {
    return { ok: false, status: 400, error: "Mã phiếu báo lỗi không hợp lệ." };
  }

  const parsed = updateBugReportSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? "Dữ liệu cập nhật không hợp lệ.",
    };
  }

  const [existing] = await db
    .select({
      bug: bugReports,
      customerName: customerAccounts.displayName,
      customerPhone: customerAccounts.phone,
    })
    .from(bugReports)
    .innerJoin(
      customerAccounts,
      eq(bugReports.customerAccountId, customerAccounts.id),
    )
    .where(eq(bugReports.id, bugId))
    .limit(1);

  if (!existing) {
    return { ok: false, status: 404, error: "Không tìm thấy phiếu báo lỗi." };
  }

  const nextStatus = parsed.data.status ?? existing.bug.status;
  const nextReply =
    parsed.data.shopReply !== undefined
      ? parsed.data.shopReply?.trim() || null
      : existing.bug.shopReply;

  const statusChanged = nextStatus !== existing.bug.status;
  const replyChanged =
    nextReply !== existing.bug.shopReply && nextReply !== null;
  const notifyCustomer =
    existing.bug.unreadForCustomer || statusChanged || replyChanged;

  const [updated] = await db
    .update(bugReports)
    .set({
      status: nextStatus,
      shopReply: nextReply,
      unreadForCounter: false,
      unreadForCustomer: notifyCustomer,
      updatedAt:
        statusChanged || parsed.data.shopReply !== undefined
          ? now
          : existing.bug.updatedAt,
    })
    .where(eq(bugReports.id, bugId))
    .returning();

  const resolved = await resolveAttachmentUrls(
    storage,
    updated.attachmentKeys,
    updated.attachmentsPurgedAt,
  );

  return {
    ok: true,
    data: {
      bug: {
        id: updated.id,
        customerAccountId: updated.customerAccountId,
        customerName: existing.customerName,
        customerPhone: existing.customerPhone,
        title: updated.title,
        description: updated.description,
        pagePath: updated.pagePath,
        deviceInfo: updated.deviceInfo,
        attachmentUrls: resolved.urls,
        attachmentsPurged: resolved.purged,
        status: updated.status,
        shopReply: updated.shopReply,
        unreadForCustomer: updated.unreadForCustomer,
        unreadForCounter: updated.unreadForCounter,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    },
  };
}
