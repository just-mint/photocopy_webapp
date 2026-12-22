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
    ALTER TABLE shop_settings
      ADD COLUMN IF NOT EXISTS print_agent_token_hash TEXT NOT NULL DEFAULT '';
  `);

  await db.execute(sql`
    ALTER TABLE shop_settings
      ADD COLUMN IF NOT EXISTS print_agent_last_seen_at TIMESTAMPTZ;
  `);

  await db.execute(sql`
    ALTER TABLE shop_settings
      ADD COLUMN IF NOT EXISTS print_agent_host TEXT NOT NULL DEFAULT '';
  `);

  await db.execute(sql`
    ALTER TABLE shop_settings
      ADD COLUMN IF NOT EXISTS print_agent_version TEXT NOT NULL DEFAULT '';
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
      paper_orientation TEXT NOT NULL DEFAULT 'auto',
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
      ADD COLUMN IF NOT EXISTS paper_orientation TEXT NOT NULL DEFAULT 'auto';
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
      last_message_seq BIGINT NOT NULL DEFAULT 0,
      customer_last_read_seq BIGINT NOT NULL DEFAULT 0,
      counter_last_read_seq BIGINT NOT NULL DEFAULT 0,
      unread_for_customer INTEGER NOT NULL DEFAULT 0,
      unread_for_counter INTEGER NOT NULL DEFAULT 0,
      last_message_preview TEXT NOT NULL DEFAULT '',
      last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await db.execute(sql`
    ALTER TABLE support_conversations
      ADD COLUMN IF NOT EXISTS last_message_seq BIGINT NOT NULL DEFAULT 0;
  `);
  await db.execute(sql`
    ALTER TABLE support_conversations
      ADD COLUMN IF NOT EXISTS customer_last_read_seq BIGINT NOT NULL DEFAULT 0;
  `);
  await db.execute(sql`
    ALTER TABLE support_conversations
      ADD COLUMN IF NOT EXISTS counter_last_read_seq BIGINT NOT NULL DEFAULT 0;
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS support_conversations_last_msg_idx
      ON support_conversations (last_message_at);
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS support_messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      conversation_id UUID NOT NULL REFERENCES support_conversations(id) ON DELETE CASCADE,
      seq BIGINT NOT NULL,
      client_message_id TEXT,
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
    ALTER TABLE support_messages
      ADD COLUMN IF NOT EXISTS seq BIGINT;
  `);
  await db.execute(sql`
    ALTER TABLE support_messages
      ADD COLUMN IF NOT EXISTS client_message_id TEXT;
  `);

  // One-time deterministic backfill for historical messages lacking `seq`,
  // preserving existing unread_for_customer and unread_for_counter counts accurately.
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(715202701)`);

    const missingCheck = await tx.execute(sql`
      SELECT 1 FROM support_messages WHERE seq IS NULL LIMIT 1
    `);
    const hasMissingSeq =
      Array.isArray(missingCheck.rows) && missingCheck.rows.length > 0;

    if (hasMissingSeq) {
      await tx.execute(sql`
        WITH existing_max AS (
          SELECT conversation_id, COALESCE(MAX(seq), 0) AS max_seq
          FROM support_messages
          WHERE seq IS NOT NULL
          GROUP BY conversation_id
        ),
        numbered AS (
          SELECT
            m.id,
            COALESCE(em.max_seq, 0) + ROW_NUMBER() OVER (
              PARTITION BY m.conversation_id
              ORDER BY m.created_at ASC, m.id ASC
            ) AS new_seq
          FROM support_messages m
          LEFT JOIN existing_max em ON em.conversation_id = m.conversation_id
          WHERE m.seq IS NULL
        )
        UPDATE support_messages m
        SET seq = n.new_seq
        FROM numbered n
        WHERE m.id = n.id;
      `);
    }

    // Backfill last_message_seq and exact read receipts ONLY for unmigrated conversations
    // (those with last_message_seq = 0 that actually have messages).
    await tx.execute(sql`
      WITH conv_max AS (
        SELECT conversation_id, MAX(seq) AS max_seq
        FROM support_messages
        GROUP BY conversation_id
      ),
      unmigrated AS (
        SELECT
          c.id,
          cm.max_seq,
          c.unread_for_customer,
          c.unread_for_counter
        FROM support_conversations c
        JOIN conv_max cm ON cm.conversation_id = c.id
        WHERE c.last_message_seq = 0 AND cm.max_seq > 0
      ),
      cust_receipt AS (
        SELECT
          u.id AS conv_id,
          CASE
            WHEN u.unread_for_customer <= 0 THEN u.max_seq
            ELSE COALESCE(
              (
                SELECT MIN(sub.seq) - 1
                FROM (
                  SELECT m.seq
                  FROM support_messages m
                  WHERE m.conversation_id = u.id AND m.sender_role = 'counter'
                  ORDER BY m.seq DESC
                  LIMIT u.unread_for_customer
                ) sub
              ),
              u.max_seq
            )
          END AS read_seq
        FROM unmigrated u
      ),
      counter_receipt AS (
        SELECT
          u.id AS conv_id,
          CASE
            WHEN u.unread_for_counter <= 0 THEN u.max_seq
            ELSE COALESCE(
              (
                SELECT MIN(sub.seq) - 1
                FROM (
                  SELECT m.seq
                  FROM support_messages m
                  WHERE m.conversation_id = u.id AND m.sender_role = 'customer'
                  ORDER BY m.seq DESC
                  LIMIT u.unread_for_counter
                ) sub
              ),
              u.max_seq
            )
          END AS read_seq
        FROM unmigrated u
      )
      UPDATE support_conversations c
      SET
        last_message_seq = u.max_seq,
        customer_last_read_seq = GREATEST(0, cr.read_seq),
        counter_last_read_seq = GREATEST(0, ctr.read_seq),
        unread_for_customer = (
          SELECT COUNT(*)::int
          FROM support_messages m
          WHERE m.conversation_id = c.id
            AND m.sender_role = 'counter'
            AND m.seq > GREATEST(0, cr.read_seq)
        ),
        unread_for_counter = (
          SELECT COUNT(*)::int
          FROM support_messages m
          WHERE m.conversation_id = c.id
            AND m.sender_role = 'customer'
            AND m.seq > GREATEST(0, ctr.read_seq)
        )
      FROM unmigrated u
      JOIN cust_receipt cr ON cr.conv_id = u.id
      JOIN counter_receipt ctr ON ctr.conv_id = u.id
      WHERE c.id = u.id;
    `);

    await tx.execute(sql`
      ALTER TABLE support_messages
        ALTER COLUMN seq SET NOT NULL;
    `);
  });

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS support_messages_conv_created_idx
      ON support_messages (conversation_id, created_at);
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS support_messages_conv_seq_uidx
      ON support_messages (conversation_id, seq);
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS support_messages_client_id_uidx
      ON support_messages (conversation_id, sender_role, client_message_id)
      WHERE client_message_id IS NOT NULL;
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

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS shop_printers (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      system_name TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      capability TEXT NOT NULL DEFAULT 'bw',
      supports_a3 BOOLEAN NOT NULL DEFAULT FALSE,
      supports_duplex BOOLEAN NOT NULL DEFAULT TRUE,
      portrait_duplex_edge TEXT NOT NULL DEFAULT 'long',
      landscape_duplex_edge TEXT NOT NULL DEFAULT 'short',
      is_default_bw BOOLEAN NOT NULL DEFAULT FALSE,
      is_default_color BOOLEAN NOT NULL DEFAULT FALSE,
      is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
      is_online BOOLEAN NOT NULL DEFAULT TRUE,
      spooler_queue_count INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      last_seen_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await db.execute(sql`
    ALTER TABLE shop_printers
      ADD COLUMN IF NOT EXISTS portrait_duplex_edge TEXT NOT NULL DEFAULT 'long';
  `);
  await db.execute(sql`
    ALTER TABLE shop_printers
      ADD COLUMN IF NOT EXISTS landscape_duplex_edge TEXT NOT NULL DEFAULT 'short';
  `);
  await db.execute(sql`
    ALTER TABLE shop_printers
      ADD COLUMN IF NOT EXISTS is_hidden BOOLEAN NOT NULL DEFAULT FALSE;
  `);
  await db.execute(sql`
    ALTER TABLE shop_printers
      ADD COLUMN IF NOT EXISTS spooler_queue_count INTEGER NOT NULL DEFAULT 0;
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS shop_printers_sort_idx
      ON shop_printers (sort_order);
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS print_dispatches (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      kind TEXT NOT NULL DEFAULT 'order',
      order_id UUID REFERENCES orders(id) ON DELETE CASCADE,
      job_id UUID REFERENCES print_jobs(id) ON DELETE CASCADE,
      printer_id UUID REFERENCES shop_printers(id) ON DELETE SET NULL,
      printer_name TEXT NOT NULL,
      printer_display_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      copies INTEGER NOT NULL DEFAULT 1,
      color_mode TEXT NOT NULL DEFAULT 'bw',
      sides TEXT NOT NULL DEFAULT 'duplex',
      duplex_edge TEXT NOT NULL DEFAULT 'long',
      paper_size TEXT NOT NULL DEFAULT 'A4',
      paper_orientation TEXT NOT NULL DEFAULT 'auto',
      page_range TEXT NOT NULL DEFAULT 'all',
      pages_per_side INTEGER NOT NULL DEFAULT 1,
      estimated_sheets INTEGER NOT NULL DEFAULT 1,
      error_message TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      claimed_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      CHECK ((kind = 'test') OR (order_id IS NOT NULL AND job_id IS NOT NULL))
    );
  `);

  await db.execute(sql`
    ALTER TABLE print_dispatches
      ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'order';
  `);
  await db.execute(sql`
    ALTER TABLE print_dispatches
      ADD COLUMN IF NOT EXISTS printer_id UUID REFERENCES shop_printers(id) ON DELETE SET NULL;
  `);
  await db.execute(sql`
    ALTER TABLE print_dispatches
      ADD COLUMN IF NOT EXISTS duplex_edge TEXT NOT NULL DEFAULT 'long';
  `);
  await db.execute(sql`
    ALTER TABLE print_dispatches
      ADD COLUMN IF NOT EXISTS estimated_sheets INTEGER NOT NULL DEFAULT 1;
  `);
  await db.execute(sql`
    ALTER TABLE print_dispatches
      ALTER COLUMN order_id DROP NOT NULL;
  `);
  await db.execute(sql`
    ALTER TABLE print_dispatches
      ALTER COLUMN job_id DROP NOT NULL;
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS print_dispatches_status_created_idx
      ON print_dispatches (status, created_at);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS print_dispatches_job_created_idx
      ON print_dispatches (job_id, created_at);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS print_dispatches_order_idx
      ON print_dispatches (order_id);
  `);

  // Reconcile any pre-existing duplicate active dispatches before adding partial unique indexes
  // Prioritize `printing` over `pending` so an already-printing job is never displaced by a newer pending job.
  await db.execute(sql`
    WITH ranked_job AS (
      SELECT id, status,
             ROW_NUMBER() OVER (
               PARTITION BY job_id
               ORDER BY CASE WHEN status = 'printing' THEN 0 ELSE 1 END, created_at DESC, id DESC
             ) AS rn
      FROM print_dispatches
      WHERE job_id IS NOT NULL AND status IN ('pending', 'printing')
    )
    UPDATE print_dispatches pd
    SET status = CASE WHEN r.status = 'printing' THEN 'unknown' ELSE 'cancelled' END,
        error_message = COALESCE(
          pd.error_message,
          CASE
            WHEN r.status = 'printing'
              THEN 'Tự động đánh dấu cần kiểm tra khi đồng bộ hàng đợi in.'
            ELSE 'Tự động hủy lệnh trùng khi đồng bộ hàng đợi in.'
          END
        ),
        completed_at = COALESCE(pd.completed_at, NOW())
    FROM ranked_job r
    WHERE pd.id = r.id AND r.rn > 1;
  `);

  await db.execute(sql`
    WITH ranked_printer AS (
      SELECT id,
             ROW_NUMBER() OVER (PARTITION BY printer_name ORDER BY claimed_at DESC NULLS LAST, created_at DESC, id DESC) AS rn
      FROM print_dispatches
      WHERE status = 'printing'
    )
    UPDATE print_dispatches pd
    SET status = 'unknown',
        error_message = COALESCE(
          pd.error_message,
          'Tự động đánh dấu cần kiểm tra khi đồng bộ khóa máy in.'
        ),
        completed_at = COALESCE(pd.completed_at, NOW())
    FROM ranked_printer r
    WHERE pd.id = r.id AND r.rn > 1;
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS print_dispatches_active_job_uidx
      ON print_dispatches (job_id)
      WHERE job_id IS NOT NULL AND status IN ('pending', 'printing');
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS print_dispatches_busy_printer_uidx
      ON print_dispatches (printer_name)
      WHERE status = 'printing';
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
