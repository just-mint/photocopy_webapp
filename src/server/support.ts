import crypto from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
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
  senderRole: SupportSenderRole;
  body: string;
  orderId: string | null;
  orderPickupCode: string | null;
  attachmentUrls: string[];
  attachmentsPurged: boolean;
  createdAt: string;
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
  const [conv] = await db
    .select()
    .from(supportConversations)
    .where(eq(supportConversations.customerAccountId, customerAccountId))
    .limit(1);

  if (!conv) {
    return { conversationId: null, messages: [] };
  }

  const rows = await db
    .select()
    .from(supportMessages)
    .where(eq(supportMessages.conversationId, conv.id))
    .orderBy(desc(supportMessages.createdAt))
    .limit(100);

  if (markRead && conv.unreadForCustomer > 0) {
    await db
      .update(supportConversations)
      .set({ unreadForCustomer: 0 })
      .where(eq(supportConversations.id, conv.id));
  }

  const ordered = rows.reverse();
  const messages: SupportMessageItem[] = await Promise.all(
    ordered.map(async (row) => {
      const resolved = await resolveAttachmentUrls(
        storage,
        row.attachmentKeys,
        row.attachmentsPurgedAt,
      );
      return {
        id: row.id,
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

  return { conversationId: conv.id, messages };
}

export async function sendCustomerChatMessage(
  db: AppDatabase,
  storage: FileStorage,
  customerAccountId: string,
  rawInput: unknown,
  now: Date = new Date(),
): Promise<SupportServiceResult<{ message: SupportMessageItem }>> {
  const parsed = sendChatMessageSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? "Dữ liệu tin nhắn không hợp lệ.",
    };
  }

  const { body, attachmentKeys, orderId } = parsed.data;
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

  const inserted = await db.transaction(async (tx) => {
    await tx
      .insert(supportConversations)
      .values({
        customerAccountId,
        unreadForCustomer: 0,
        unreadForCounter: 0,
        lastMessagePreview: preview,
        lastMessageAt: now,
        createdAt: now,
      })
      .onConflictDoNothing({ target: supportConversations.customerAccountId });

    const [conv] = await tx
      .select()
      .from(supportConversations)
      .where(eq(supportConversations.customerAccountId, customerAccountId))
      .limit(1);

    if (!conv) {
      throw new Error("Không thể khởi tạo hội thoại hỗ trợ.");
    }

    const [msg] = await tx
      .insert(supportMessages)
      .values({
        conversationId: conv.id,
        senderRole: "customer",
        body,
        orderId: resolvedOrderId,
        orderPickupCode: resolvedPickupCode,
        attachmentKeys,
        attachmentsPurgedAt: attachmentKeys.length === 0 ? now : null,
        createdAt: now,
      })
      .returning();

    await tx
      .update(supportConversations)
      .set({
        unreadForCustomer: 0,
        unreadForCounter: sql`${supportConversations.unreadForCounter} + 1`,
        lastMessagePreview: preview,
        lastMessageAt: now,
      })
      .where(eq(supportConversations.id, conv.id));

    return msg;
  });

  const resolvedUrls = await resolveAttachmentUrls(
    storage,
    inserted.attachmentKeys,
    inserted.attachmentsPurgedAt,
  );

  return {
    ok: true,
    data: {
      message: {
        id: inserted.id,
        senderRole: inserted.senderRole,
        body: inserted.body,
        orderId: inserted.orderId,
        orderPickupCode: inserted.orderPickupCode,
        attachmentUrls: resolvedUrls.urls,
        attachmentsPurged: resolvedUrls.purged,
        createdAt: inserted.createdAt.toISOString(),
      },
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

  const [row] = await db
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
    return { ok: false, status: 404, error: "Không tìm thấy hội thoại." };
  }

  const [msgRows, recentOrdersRows] = await Promise.all([
    db
      .select()
      .from(supportMessages)
      .where(eq(supportMessages.conversationId, row.conv.id))
      .orderBy(desc(supportMessages.createdAt))
      .limit(100),
    db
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

  if (markRead && row.conv.unreadForCounter > 0) {
    await db
      .update(supportConversations)
      .set({ unreadForCounter: 0 })
      .where(eq(supportConversations.id, row.conv.id));
  }

  const ordered = msgRows.reverse();
  const messages: SupportMessageItem[] = await Promise.all(
    ordered.map(async (msg) => {
      const resolved = await resolveAttachmentUrls(
        storage,
        msg.attachmentKeys,
        msg.attachmentsPurgedAt,
      );
      return {
        id: msg.id,
        senderRole: msg.senderRole,
        body: msg.body,
        orderId: msg.orderId,
        orderPickupCode: msg.orderPickupCode,
        attachmentUrls: resolved.urls,
        attachmentsPurged: resolved.purged,
        createdAt: msg.createdAt.toISOString(),
      };
    }),
  );

  return {
    ok: true,
    data: {
      conversation: {
        id: row.conv.id,
        customerAccountId: row.conv.customerAccountId,
        customerName: row.customer.displayName,
        customerPhone: row.customer.phone,
        unreadForCounter: markRead ? 0 : row.conv.unreadForCounter,
        lastMessagePreview: row.conv.lastMessagePreview,
        lastMessageAt: row.conv.lastMessageAt.toISOString(),
      },
      customer: {
        id: row.customer.id,
        displayName: row.customer.displayName,
        phone: row.customer.phone,
        email: row.customer.email ?? null,
      },
      recentOrders: recentOrdersRows.map((o) => ({
        id: o.id,
        pickupCode: o.pickupCode,
        status: o.status,
        createdAt: o.createdAt.toISOString(),
      })),
      messages,
    },
  };
}

export async function sendCounterChatMessage(
  db: AppDatabase,
  storage: FileStorage,
  conversationId: string,
  rawInput: unknown,
  now: Date = new Date(),
): Promise<SupportServiceResult<{ message: SupportMessageItem }>> {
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

  const { body, attachmentKeys } = parsed.data;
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

  const [conv] = await db
    .select()
    .from(supportConversations)
    .where(eq(supportConversations.id, conversationId))
    .limit(1);

  if (!conv) {
    return { ok: false, status: 404, error: "Không tìm thấy hội thoại." };
  }

  const preview = buildMessagePreview(body, attachmentKeys.length);

  const inserted = await db.transaction(async (tx) => {
    const [msg] = await tx
      .insert(supportMessages)
      .values({
        conversationId: conv.id,
        senderRole: "counter",
        body,
        orderId: null,
        orderPickupCode: null,
        attachmentKeys,
        attachmentsPurgedAt: attachmentKeys.length === 0 ? now : null,
        createdAt: now,
      })
      .returning();

    await tx
      .update(supportConversations)
      .set({
        unreadForCounter: 0,
        unreadForCustomer: sql`${supportConversations.unreadForCustomer} + 1`,
        lastMessagePreview: preview,
        lastMessageAt: now,
      })
      .where(eq(supportConversations.id, conv.id));

    return msg;
  });

  const resolvedUrls = await resolveAttachmentUrls(
    storage,
    inserted.attachmentKeys,
    inserted.attachmentsPurgedAt,
  );

  return {
    ok: true,
    data: {
      message: {
        id: inserted.id,
        senderRole: inserted.senderRole,
        body: inserted.body,
        orderId: inserted.orderId,
        orderPickupCode: inserted.orderPickupCode,
        attachmentUrls: resolvedUrls.urls,
        attachmentsPurged: resolvedUrls.purged,
        createdAt: inserted.createdAt.toISOString(),
      },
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
