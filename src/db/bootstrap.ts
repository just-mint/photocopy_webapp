import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { hashPin } from "@/auth/pin";
import { DEFAULT_PRICING_RULES } from "@/domain/pricing";
import { generateVapidKeys } from "@/server/web-push";
import * as schema from "./schema";

export type AppDatabase = NodePgDatabase<typeof schema>;

export async function ensureDatabaseReady(db: AppDatabase): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS shop_settings (
      id INTEGER PRIMARY KEY DEFAULT 1,
      shop_name TEXT NOT NULL DEFAULT 'Photocopy 115',
      is_open BOOLEAN NOT NULL DEFAULT TRUE,
      opening_hours_text TEXT NOT NULL DEFAULT '07:00 – 21:00 (Thứ 2 – Chủ nhật)',
      deposit_threshold_vnd INTEGER NOT NULL DEFAULT 50000,
      rounding_unit_vnd INTEGER NOT NULL DEFAULT 1000,
      bank_bin TEXT NOT NULL DEFAULT '',
      bank_account_no TEXT NOT NULL DEFAULT '',
      bank_account_name TEXT NOT NULL DEFAULT '',
      vapid_public_key TEXT NOT NULL DEFAULT '',
      vapid_private_key TEXT NOT NULL DEFAULT '',
      counter_pin_hash TEXT NOT NULL,
      owner_pin_hash TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await db.execute(sql`
    ALTER TABLE shop_settings
      ADD COLUMN IF NOT EXISTS retention_hours INTEGER NOT NULL DEFAULT 24;
  `);

  await db.execute(sql`
    ALTER TABLE shop_settings
      ADD COLUMN IF NOT EXISTS vapid_public_key TEXT NOT NULL DEFAULT '';
  `);

  await db.execute(sql`
    ALTER TABLE shop_settings
      ADD COLUMN IF NOT EXISTS vapid_private_key TEXT NOT NULL DEFAULT '';
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS pricing_rules (
      id INTEGER PRIMARY KEY DEFAULT 1,
      rules JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS customer_accounts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      phone TEXT NOT NULL UNIQUE,
      email TEXT,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await db.execute(sql`
    ALTER TABLE customer_accounts
      ADD COLUMN IF NOT EXISTS email TEXT;
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS customer_accounts_email_idx
      ON customer_accounts (email);
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS upload_batches (
      batch_hash TEXT PRIMARY KEY,
      proof_hash TEXT NOT NULL,
      storage_keys TEXT[] NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      claimed BOOLEAN NOT NULL DEFAULT FALSE
    );
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS orders (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      pickup_code TEXT NOT NULL,
      business_date DATE NOT NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      phone_last4 TEXT NOT NULL,
      access_token_hash TEXT NOT NULL,
      order_channel TEXT NOT NULL DEFAULT 'direct',
      customer_account_id UUID REFERENCES customer_accounts(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      is_price_estimate BOOLEAN NOT NULL DEFAULT FALSE,
      estimated_price_vnd INTEGER NOT NULL,
      final_price_vnd INTEGER,
      payment_method TEXT NOT NULL DEFAULT 'none',
      deposit_paid BOOLEAN NOT NULL DEFAULT FALSE,
      operator_note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      closed_at TIMESTAMPTZ,
      files_purged_at TIMESTAMPTZ
    );
  `);

  await db.execute(sql`
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS deposit_amount_vnd INTEGER;
  `);

  await db.execute(sql`
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS upload_batch_hash TEXT;
  `);
  await db.execute(sql`
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS submission_hash TEXT;
  `);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS orders_upload_batch_idx ON orders (upload_batch_hash);
  `);

  await db.execute(sql`
    ALTER TABLE orders
      ADD COLUMN IF NOT EXISTS order_channel TEXT NOT NULL DEFAULT 'direct';
  `);

  await db.execute(sql`
    ALTER TABLE orders
      ADD COLUMN IF NOT EXISTS customer_account_id UUID REFERENCES customer_accounts(id) ON DELETE SET NULL;
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS orders_business_date_pickup_code_idx
      ON orders (business_date, pickup_code);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS orders_status_idx
      ON orders (status);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS orders_customer_account_id_idx
      ON orders (customer_account_id);
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS submission_failures (
      day DATE PRIMARY KEY,
      attempts INTEGER NOT NULL DEFAULT 0
    );
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS print_jobs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      job_kind TEXT NOT NULL,
      original_filenames TEXT[] NOT NULL,
      r2_original_keys TEXT[] NOT NULL,
      r2_print_pdf_key TEXT,
      total_size_bytes BIGINT NOT NULL,
      detected_pages INTEGER,
      copies INTEGER NOT NULL DEFAULT 1,
      color_mode TEXT NOT NULL DEFAULT 'bw',
      sides TEXT NOT NULL DEFAULT 'duplex',
      paper_size TEXT NOT NULL DEFAULT 'A4',
      paper_orientation TEXT NOT NULL DEFAULT 'portrait',
      cover_type TEXT NOT NULL DEFAULT 'none',
      page_range TEXT NOT NULL DEFAULT 'all',
      pages_per_side INTEGER NOT NULL DEFAULT 1,
      finishing TEXT NOT NULL DEFAULT 'none',
      binding_gutter BOOLEAN NOT NULL DEFAULT FALSE,
      customer_note TEXT,
      job_price_vnd INTEGER NOT NULL
    );
  `);

  await db.execute(sql`
    ALTER TABLE print_jobs
      ADD COLUMN IF NOT EXISTS binding_gutter BOOLEAN NOT NULL DEFAULT FALSE;
  `);

  await db.execute(sql`
    ALTER TABLE print_jobs
      ADD COLUMN IF NOT EXISTS paper_orientation TEXT NOT NULL DEFAULT 'portrait';
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS print_jobs_order_id_idx
      ON print_jobs (order_id);
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      endpoint TEXT NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      target_key TEXT NOT NULL,
      role TEXT NOT NULL,
      order_id UUID REFERENCES orders(id) ON DELETE CASCADE,
      customer_account_id UUID REFERENCES customer_accounts(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_target_idx
      ON push_subscriptions (endpoint, target_key);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS push_subscriptions_order_id_idx
      ON push_subscriptions (order_id);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS push_subscriptions_account_id_idx
      ON push_subscriptions (customer_account_id);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS push_subscriptions_role_idx
      ON push_subscriptions (role);
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS password_reset_otps (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      customer_account_id UUID NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
      otp_hash TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      consumed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS password_reset_otps_account_idx
      ON password_reset_otps (customer_account_id);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS password_reset_otps_expires_idx
      ON password_reset_otps (expires_at);
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS rate_limit_buckets (
      bucket_key TEXT PRIMARY KEY,
      hit_timestamps_ms JSONB NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL
    );
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS rate_limit_buckets_expires_at_idx
      ON rate_limit_buckets (expires_at);
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS support_conversations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      customer_account_id UUID NOT NULL UNIQUE REFERENCES customer_accounts(id) ON DELETE CASCADE,
      unread_for_customer INTEGER NOT NULL DEFAULT 0,
      unread_for_counter INTEGER NOT NULL DEFAULT 0,
      last_message_preview TEXT NOT NULL DEFAULT '',
      last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS support_conversations_last_msg_idx
      ON support_conversations (last_message_at);
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS support_messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      conversation_id UUID NOT NULL REFERENCES support_conversations(id) ON DELETE CASCADE,
      sender_role TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
      order_pickup_code TEXT,
      attachment_keys TEXT[] NOT NULL DEFAULT '{}',
      attachments_purged_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS support_messages_conv_created_idx
      ON support_messages (conversation_id, created_at);
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS bug_reports (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      customer_account_id UUID NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      page_path TEXT NOT NULL DEFAULT '/',
      device_info TEXT NOT NULL DEFAULT '',
      attachment_keys TEXT[] NOT NULL DEFAULT '{}',
      attachments_purged_at TIMESTAMPTZ,
      status TEXT NOT NULL DEFAULT 'open',
      shop_reply TEXT,
      unread_for_customer BOOLEAN NOT NULL DEFAULT FALSE,
      unread_for_counter BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS bug_reports_account_created_idx
      ON bug_reports (customer_account_id, created_at);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS bug_reports_status_created_idx
      ON bug_reports (status, created_at);
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS order_feedback (
      order_id UUID PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
      stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
      comment TEXT NOT NULL DEFAULT '' CHECK (char_length(comment) <= 500),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const counterPin = process.env.INITIAL_COUNTER_PIN?.trim() || "1234";
  const ownerPin = process.env.INITIAL_OWNER_PIN?.trim() || "9999";
  const seedVapid = generateVapidKeys();

  await db
    .insert(schema.shopSettings)
    .values({
      id: 1,
      counterPinHash: hashPin(counterPin),
      ownerPinHash: hashPin(ownerPin),
      vapidPublicKey: seedVapid.publicKey,
      vapidPrivateKey: seedVapid.privateKey,
    })
    .onConflictDoNothing({ target: schema.shopSettings.id });

  await db.execute(sql`
    UPDATE shop_settings
    SET vapid_public_key = ${seedVapid.publicKey},
        vapid_private_key = ${seedVapid.privateKey}
    WHERE id = 1 AND (vapid_public_key = '' OR vapid_private_key = '');
  `);

  await db.execute(sql`
    UPDATE shop_settings
    SET shop_name = 'Photocopy 115'
    WHERE id = 1 AND shop_name = 'Photocopy Gia Đình';
  `);

  await db
    .insert(schema.pricingRules)
    .values({
      id: 1,
      rules: DEFAULT_PRICING_RULES,
    })
    .onConflictDoNothing({ target: schema.pricingRules.id });
}
