import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { PricingRulesConfig } from "@/domain/pricing";
import type {
  BugReportStatus,
  ColorMode,
  CoverType,
  DuplexEdge,
  FinishingType,
  OrderChannel,
  OrderStatus,
  PagesPerSide,
  PaperOrientation,
  PaperSize,
  PaymentMethod,
  PrintDispatchKind,
  PrintDispatchStatus,
  PrinterCapability,
  PrintJobKind,
  SidesMode,
  SupportSenderRole,
} from "@/domain/types";

export const shopSettings = pgTable("shop_settings", {
  id: integer("id").primaryKey().default(1),
  shopName: text("shop_name").notNull().default("Photocopy 115"),
  isOpen: boolean("is_open").notNull().default(true),
  openingHoursText: text("opening_hours_text")
    .notNull()
    .default("07:00 – 21:00 (Thứ 2 – Chủ nhật)"),
  retentionHours: integer("retention_hours").notNull().default(24),
  depositThresholdVnd: integer("deposit_threshold_vnd")
    .notNull()
    .default(50000),
  roundingUnitVnd: integer("rounding_unit_vnd").notNull().default(1000),
  bankBin: text("bank_bin").notNull().default(""),
  bankAccountNo: text("bank_account_no").notNull().default(""),
  bankAccountName: text("bank_account_name").notNull().default(""),
  vapidPublicKey: text("vapid_public_key").notNull().default(""),
  vapidPrivateKey: text("vapid_private_key").notNull().default(""),
  printAgentTokenHash: text("print_agent_token_hash").notNull().default(""),
  printAgentLastSeenAt: timestamp("print_agent_last_seen_at", {
    withTimezone: true,
  }),
  printAgentHost: text("print_agent_host").notNull().default(""),
  printAgentVersion: text("print_agent_version").notNull().default(""),
  counterPinHash: text("counter_pin_hash").notNull(),
  ownerPinHash: text("owner_pin_hash").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const pricingRules = pgTable("pricing_rules", {
  id: integer("id").primaryKey().default(1),
  rules: jsonb("rules").$type<PricingRulesConfig>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const customerAccounts = pgTable(
  "customer_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    phone: text("phone").notNull().unique(),
    email: text("email"),
    displayName: text("display_name").notNull(),
    passwordHash: text("password_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("customer_accounts_email_idx").on(table.email)],
);

export const uploadBatches = pgTable("upload_batches", {
  batchHash: text("batch_hash").primaryKey(),
  proofHash: text("proof_hash").notNull(),
  storageKeys: text("storage_keys").array().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  claimed: boolean("claimed").notNull().default(false),
});

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    uploadBatchHash: text("upload_batch_hash"),
    submissionHash: text("submission_hash"),
    pickupCode: text("pickup_code").notNull(),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone").notNull(),
    phoneLast4: text("phone_last4").notNull(),
    accessTokenHash: text("access_token_hash").notNull(),
    orderChannel: text("order_channel")
      .$type<OrderChannel>()
      .notNull()
      .default("direct"),
    customerAccountId: uuid("customer_account_id").references(
      () => customerAccounts.id,
      { onDelete: "set null" },
    ),
    status: text("status").$type<OrderStatus>().notNull().default("queued"),
    isPriceEstimate: boolean("is_price_estimate").notNull().default(false),
    estimatedPriceVnd: integer("estimated_price_vnd").notNull(),
    finalPriceVnd: integer("final_price_vnd"),
    paymentMethod: text("payment_method")
      .$type<PaymentMethod>()
      .notNull()
      .default("none"),
    depositAmountVnd: integer("deposit_amount_vnd"),
    depositPaid: boolean("deposit_paid").notNull().default(false),
    operatorNote: text("operator_note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    filesPurgedAt: timestamp("files_purged_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("orders_upload_batch_idx").on(table.uploadBatchHash),
    uniqueIndex("orders_business_date_pickup_code_idx").on(
      table.businessDate,
      table.pickupCode,
    ),
    index("orders_status_idx").on(table.status),
    index("orders_customer_account_id_idx").on(table.customerAccountId),
  ],
);

export const printJobs = pgTable(
  "print_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    jobKind: text("job_kind").$type<PrintJobKind>().notNull(),
    originalFilenames: text("original_filenames").array().notNull(),
    r2OriginalKeys: text("r2_original_keys").array().notNull(),
    r2PrintPdfKey: text("r2_print_pdf_key"),
    totalSizeBytes: bigint("total_size_bytes", { mode: "number" }).notNull(),
    detectedPages: integer("detected_pages"),
    copies: integer("copies").notNull().default(1),
    colorMode: text("color_mode").$type<ColorMode>().notNull().default("bw"),
    sides: text("sides").$type<SidesMode>().notNull().default("duplex"),
    paperSize: text("paper_size").$type<PaperSize>().notNull().default("A4"),
    paperOrientation: text("paper_orientation")
      .$type<PaperOrientation>()
      .notNull()
      .default("auto"),
    coverType: text("cover_type")
      .$type<CoverType>()
      .notNull()
      .default("none"),
    pageRange: text("page_range").notNull().default("all"),
    pagesPerSide: integer("pages_per_side")
      .$type<PagesPerSide>()
      .notNull()
      .default(1),
    finishing: text("finishing")
      .$type<FinishingType>()
      .notNull()
      .default("none"),
    bindingGutter: boolean("binding_gutter").notNull().default(false),
    customerNote: text("customer_note"),
    jobPriceVnd: integer("job_price_vnd").notNull(),
  },
  (table) => [index("print_jobs_order_id_idx").on(table.orderId)],
);

export type PushRecipientRole = "customer" | "counter";

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    targetKey: text("target_key").notNull(),
    role: text("role").$type<PushRecipientRole>().notNull(),
    orderId: uuid("order_id").references(() => orders.id, {
      onDelete: "cascade",
    }),
    customerAccountId: uuid("customer_account_id").references(
      () => customerAccounts.id,
      { onDelete: "cascade" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("push_subscriptions_endpoint_target_idx").on(
      table.endpoint,
      table.targetKey,
    ),
    index("push_subscriptions_order_id_idx").on(table.orderId),
    index("push_subscriptions_account_id_idx").on(table.customerAccountId),
    index("push_subscriptions_role_idx").on(table.role),
  ],
);

export const passwordResetOtps = pgTable(
  "password_reset_otps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerAccountId: uuid("customer_account_id")
      .notNull()
      .references(() => customerAccounts.id, { onDelete: "cascade" }),
    otpHash: text("otp_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("password_reset_otps_account_idx").on(table.customerAccountId),
    index("password_reset_otps_expires_idx").on(table.expiresAt),
  ],
);

export const rateLimitBuckets = pgTable(
  "rate_limit_buckets",
  {
    bucketKey: text("bucket_key").primaryKey(),
    hitTimestampsMs: jsonb("hit_timestamps_ms").$type<number[]>().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("rate_limit_buckets_expires_at_idx").on(table.expiresAt)],
);

export const supportConversations = pgTable(
  "support_conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerAccountId: uuid("customer_account_id")
      .notNull()
      .unique()
      .references(() => customerAccounts.id, { onDelete: "cascade" }),
    lastMessageSeq: bigint("last_message_seq", { mode: "number" })
      .notNull()
      .default(0),
    customerLastReadSeq: bigint("customer_last_read_seq", { mode: "number" })
      .notNull()
      .default(0),
    counterLastReadSeq: bigint("counter_last_read_seq", { mode: "number" })
      .notNull()
      .default(0),
    unreadForCustomer: integer("unread_for_customer").notNull().default(0),
    unreadForCounter: integer("unread_for_counter").notNull().default(0),
    lastMessagePreview: text("last_message_preview").notNull().default(""),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("support_conversations_last_msg_idx").on(table.lastMessageAt),
  ],
);

export const supportMessages = pgTable(
  "support_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => supportConversations.id, { onDelete: "cascade" }),
    seq: bigint("seq", { mode: "number" }).notNull(),
    clientMessageId: text("client_message_id"),
    senderRole: text("sender_role").$type<SupportSenderRole>().notNull(),
    body: text("body").notNull().default(""),
    orderId: uuid("order_id").references(() => orders.id, {
      onDelete: "set null",
    }),
    orderPickupCode: text("order_pickup_code"),
    attachmentKeys: text("attachment_keys").array().notNull(),
    attachmentsPurgedAt: timestamp("attachments_purged_at", {
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("support_messages_conv_created_idx").on(
      table.conversationId,
      table.createdAt,
    ),
    uniqueIndex("support_messages_conv_seq_uidx").on(
      table.conversationId,
      table.seq,
    ),
  ],
);

export const bugReports = pgTable(
  "bug_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerAccountId: uuid("customer_account_id")
      .notNull()
      .references(() => customerAccounts.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").notNull(),
    pagePath: text("page_path").notNull().default("/"),
    deviceInfo: text("device_info").notNull().default(""),
    attachmentKeys: text("attachment_keys").array().notNull(),
    attachmentsPurgedAt: timestamp("attachments_purged_at", {
      withTimezone: true,
    }),
    status: text("status").$type<BugReportStatus>().notNull().default("open"),
    shopReply: text("shop_reply"),
    unreadForCustomer: boolean("unread_for_customer").notNull().default(false),
    unreadForCounter: boolean("unread_for_counter").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("bug_reports_account_created_idx").on(
      table.customerAccountId,
      table.createdAt,
    ),
    index("bug_reports_status_created_idx").on(table.status, table.createdAt),
  ],
);

export const submissionFailures = pgTable("submission_failures", {
  day: date("day", { mode: "string" }).primaryKey(),
  attempts: integer("attempts").notNull().default(0),
});

export const orderFeedback = pgTable("order_feedback", {
  orderId: uuid("order_id")
    .primaryKey()
    .references(() => orders.id, { onDelete: "cascade" }),
  stars: integer("stars").notNull(),
  comment: text("comment").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const shopPrinters = pgTable(
  "shop_printers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    systemName: text("system_name").notNull().unique(),
    displayName: text("display_name").notNull(),
    capability: text("capability")
      .$type<PrinterCapability>()
      .notNull()
      .default("bw"),
    supportsA3: boolean("supports_a3").notNull().default(false),
    supportsDuplex: boolean("supports_duplex").notNull().default(true),
    portraitDuplexEdge: text("portrait_duplex_edge")
      .$type<DuplexEdge>()
      .notNull()
      .default("long"),
    landscapeDuplexEdge: text("landscape_duplex_edge")
      .$type<DuplexEdge>()
      .notNull()
      .default("short"),
    isDefaultBw: boolean("is_default_bw").notNull().default(false),
    isDefaultColor: boolean("is_default_color").notNull().default(false),
    isEnabled: boolean("is_enabled").notNull().default(true),
    isHidden: boolean("is_hidden").notNull().default(false),
    isOnline: boolean("is_online").notNull().default(true),
    spoolerQueueCount: integer("spooler_queue_count").notNull().default(0),
    sortOrder: integer("sort_order").notNull().default(0),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("shop_printers_sort_idx").on(table.sortOrder)],
);

export const printDispatches = pgTable(
  "print_dispatches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").$type<PrintDispatchKind>().notNull().default("order"),
    orderId: uuid("order_id").references(() => orders.id, {
      onDelete: "cascade",
    }),
    jobId: uuid("job_id").references(() => printJobs.id, {
      onDelete: "cascade",
    }),
    printerId: uuid("printer_id").references(() => shopPrinters.id, {
      onDelete: "set null",
    }),
    printerName: text("printer_name").notNull(),
    printerDisplayName: text("printer_display_name").notNull(),
    status: text("status")
      .$type<PrintDispatchStatus>()
      .notNull()
      .default("pending"),
    copies: integer("copies").notNull().default(1),
    colorMode: text("color_mode").$type<ColorMode>().notNull().default("bw"),
    sides: text("sides").$type<SidesMode>().notNull().default("duplex"),
    duplexEdge: text("duplex_edge")
      .$type<DuplexEdge>()
      .notNull()
      .default("long"),
    paperSize: text("paper_size").$type<PaperSize>().notNull().default("A4"),
    paperOrientation: text("paper_orientation")
      .$type<PaperOrientation>()
      .notNull()
      .default("auto"),
    pageRange: text("page_range").notNull().default("all"),
    pagesPerSide: integer("pages_per_side")
      .$type<PagesPerSide>()
      .notNull()
      .default(1),
    estimatedSheets: integer("estimated_sheets").notNull().default(1),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    index("print_dispatches_status_created_idx").on(
      table.status,
      table.createdAt,
    ),
    index("print_dispatches_job_created_idx").on(table.jobId, table.createdAt),
    index("print_dispatches_order_idx").on(table.orderId),
  ],
);
