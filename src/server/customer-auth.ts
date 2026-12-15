import crypto from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  verifyCustomerSessionToken,
} from "@/auth/customer-session";
import { hashPin, verifyPin } from "@/auth/pin";
import { getSessionSecret } from "@/auth/token-edge";
import type { AppDatabase } from "@/db/bootstrap";
import {
  customerAccounts,
  orders,
  passwordResetOtps,
  printJobs,
} from "@/db/schema";
import { normalizeVietnamPhone } from "@/domain/files";
import type { OrderChannel, OrderStatus } from "@/domain/types";
import type { CookieReader } from "./order-auth";

const phoneField = z
  .string()
  .trim()
  .transform((val, ctx) => {
    const normalized = normalizeVietnamPhone(val);
    if (!normalized) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Số điện thoại phải gồm 10 chữ số (bắt đầu bằng số 0).",
      });
      return z.NEVER;
    }
    return normalized;
  });

const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .email("Vui lòng nhập Email hợp lệ để khôi phục mật khẩu khi quên.")
  .max(160, "Email tối đa 160 ký tự.");

export const registerCustomerSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, "Vui lòng nhập tên hiển thị.")
    .max(60, "Tên tối đa 60 ký tự."),
  phone: phoneField,
  email: emailField,
  password: z
    .string()
    .min(6, "Mật khẩu cần ít nhất 6 ký tự.")
    .max(100, "Mật khẩu tối đa 100 ký tự."),
});

export const loginCustomerSchema = z.object({
  phone: phoneField,
  password: z
    .string()
    .min(1, "Vui lòng nhập mật khẩu.")
    .max(100, "Mật khẩu không hợp lệ."),
});

export interface PublicCustomerAccount {
  id: string;
  displayName: string;
  phone: string;
  email: string | null;
  createdAt: string;
}

export type CustomerAuthResult =
  | { ok: true; account: PublicCustomerAccount }
  | { ok: false; status: number; error: string };

export async function registerCustomerAccount(
  db: AppDatabase,
  rawInput: unknown,
): Promise<CustomerAuthResult> {
  const parsed = registerCustomerSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? "Thông tin đăng ký chưa hợp lệ.",
    };
  }

  const [existingPhone] = await db
    .select({ id: customerAccounts.id })
    .from(customerAccounts)
    .where(eq(customerAccounts.phone, parsed.data.phone))
    .limit(1);

  if (existingPhone) {
    return {
      ok: false,
      status: 409,
      error:
        "Số điện thoại này đã được đăng ký. Vui lòng chuyển sang tab Đăng nhập.",
    };
  }

  const [existingEmail] = await db
    .select({ id: customerAccounts.id })
    .from(customerAccounts)
    .where(eq(customerAccounts.email, parsed.data.email))
    .limit(1);

  if (existingEmail) {
    return {
      ok: false,
      status: 409,
      error:
        "Email này đã gắn với một tài khoản khác. Vui lòng dùng Email khác.",
    };
  }

  const passwordHash = hashPin(parsed.data.password);
  const [inserted] = await db
    .insert(customerAccounts)
    .values({
      phone: parsed.data.phone,
      email: parsed.data.email,
      displayName: parsed.data.displayName,
      passwordHash,
    })
    .returning({
      id: customerAccounts.id,
      displayName: customerAccounts.displayName,
      phone: customerAccounts.phone,
      email: customerAccounts.email,
      createdAt: customerAccounts.createdAt,
    });

  return {
    ok: true,
    account: {
      id: inserted.id,
      displayName: inserted.displayName,
      phone: inserted.phone,
      email: inserted.email ?? null,
      createdAt: inserted.createdAt.toISOString(),
    },
  };
}

export async function authenticateCustomerAccount(
  db: AppDatabase,
  rawInput: unknown,
): Promise<CustomerAuthResult> {
  const parsed = loginCustomerSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? "Thông tin đăng nhập chưa hợp lệ.",
    };
  }

  const [row] = await db
    .select()
    .from(customerAccounts)
    .where(eq(customerAccounts.phone, parsed.data.phone))
    .limit(1);

  if (!row || !verifyPin(parsed.data.password, row.passwordHash)) {
    return {
      ok: false,
      status: 401,
      error: "Số điện thoại hoặc mật khẩu chưa chính xác.",
    };
  }

  return {
    ok: true,
    account: {
      id: row.id,
      displayName: row.displayName,
      phone: row.phone,
      email: row.email ?? null,
      createdAt: row.createdAt.toISOString(),
    },
  };
}

export async function getCurrentCustomerAccount(
  db: AppDatabase,
  cookieStore: CookieReader,
): Promise<PublicCustomerAccount | null> {
  const rawToken = cookieStore.get(CUSTOMER_SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return null;

  const verified = await verifyCustomerSessionToken(
    rawToken,
    getSessionSecret(),
  );
  if (!verified.valid || !verified.accountId) {
    return null;
  }

  const [row] = await db
    .select({
      id: customerAccounts.id,
      displayName: customerAccounts.displayName,
      phone: customerAccounts.phone,
      email: customerAccounts.email,
      createdAt: customerAccounts.createdAt,
    })
    .from(customerAccounts)
    .where(eq(customerAccounts.id, verified.accountId))
    .limit(1);

  if (!row) return null;

  return {
    id: row.id,
    displayName: row.displayName,
    phone: row.phone,
    email: row.email ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

const updateAccountSecuritySchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, "Vui lòng nhập mật khẩu hiện tại để xác nhận."),
    email: emailField.optional(),
    newPassword: z
      .string()
      .min(6, "Mật khẩu mới cần ít nhất 6 ký tự.")
      .max(100, "Mật khẩu mới tối đa 100 ký tự.")
      .optional(),
  })
  .refine((data) => Boolean(data.email || data.newPassword), {
    message: "Vui lòng nhập Email mới hoặc Mật khẩu mới để cập nhật.",
  });

export async function updateCustomerAccountSecurity(
  db: AppDatabase,
  accountId: string,
  rawInput: unknown,
): Promise<CustomerAuthResult> {
  const parsed = updateAccountSecuritySchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? "Dữ liệu cập nhật chưa hợp lệ.",
    };
  }

  const [row] = await db
    .select()
    .from(customerAccounts)
    .where(eq(customerAccounts.id, accountId))
    .limit(1);

  if (!row) {
    return { ok: false, status: 404, error: "Không tìm thấy tài khoản." };
  }

  if (!verifyPin(parsed.data.currentPassword, row.passwordHash)) {
    return {
      ok: false,
      status: 401,
      error: "Mật khẩu hiện tại chưa chính xác.",
    };
  }

  const patch: Partial<typeof customerAccounts.$inferInsert> = {};
  if (parsed.data.email && parsed.data.email !== row.email) {
    const [dup] = await db
      .select({ id: customerAccounts.id })
      .from(customerAccounts)
      .where(
        and(
          eq(customerAccounts.email, parsed.data.email),
          ne(customerAccounts.id, accountId),
        ),
      )
      .limit(1);
    if (dup) {
      return {
        ok: false,
        status: 409,
        error: "Email này đã được sử dụng cho một tài khoản khác.",
      };
    }
    patch.email = parsed.data.email;
  }

  if (parsed.data.newPassword) {
    patch.passwordHash = hashPin(parsed.data.newPassword);
  }

  if (Object.keys(patch).length === 0) {
    return {
      ok: true,
      account: {
        id: row.id,
        displayName: row.displayName,
        phone: row.phone,
        email: row.email ?? null,
        createdAt: row.createdAt.toISOString(),
      },
    };
  }

  const [updated] = await db
    .update(customerAccounts)
    .set(patch)
    .where(eq(customerAccounts.id, accountId))
    .returning({
      id: customerAccounts.id,
      displayName: customerAccounts.displayName,
      phone: customerAccounts.phone,
      email: customerAccounts.email,
      createdAt: customerAccounts.createdAt,
    });

  return {
    ok: true,
    account: {
      id: updated.id,
      displayName: updated.displayName,
      phone: updated.phone,
      email: updated.email ?? null,
      createdAt: updated.createdAt.toISOString(),
    },
  };
}

export function normalizeRecoveryIdentifier(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes("@")) {
    return trimmed.toLowerCase();
  }
  return normalizeVietnamPhone(trimmed);
}

async function findAccountByIdentifier(
  db: AppDatabase,
  rawIdentifier: string,
): Promise<typeof customerAccounts.$inferSelect | null> {
  const normalized = normalizeRecoveryIdentifier(rawIdentifier);
  if (!normalized) return null;

  const [row] = await db
    .select()
    .from(customerAccounts)
    .where(
      normalized.includes("@")
        ? eq(customerAccounts.email, normalized)
        : eq(customerAccounts.phone, normalized),
    )
    .limit(1);

  return row ?? null;
}

export type CreatePasswordResetOtpResult =
  | { ok: true; otpCode: string; account: PublicCustomerAccount }
  | { ok: false; status: number; error: string };

export async function createPasswordResetOtpForIdentifier(
  db: AppDatabase,
  rawIdentifier: string,
  now: Date = new Date(),
): Promise<CreatePasswordResetOtpResult> {
  const row = await findAccountByIdentifier(db, rawIdentifier);
  if (!row) {
    return {
      ok: false,
      status: 404,
      error: "Không tìm thấy tài khoản với Số điện thoại hoặc Email này.",
    };
  }

  if (!row.email) {
    return {
      ok: false,
      status: 400,
      error:
        "Tài khoản này chưa có Email khôi phục. Vui lòng liên hệ quầy Photocopy 115 để được hỗ trợ.",
    };
  }

  const otpCode = String(crypto.randomInt(100000, 1000000));
  const otpHash = hashPin(otpCode);
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000);

  await db.transaction(async (tx) => {
    await tx
      .update(passwordResetOtps)
      .set({ consumedAt: now })
      .where(
        and(
          eq(passwordResetOtps.customerAccountId, row.id),
          isNull(passwordResetOtps.consumedAt),
        ),
      );

    await tx.insert(passwordResetOtps).values({
      customerAccountId: row.id,
      otpHash,
      expiresAt,
    });
  });

  return {
    ok: true,
    otpCode,
    account: {
      id: row.id,
      displayName: row.displayName,
      phone: row.phone,
      email: row.email,
      createdAt: row.createdAt.toISOString(),
    },
  };
}

const resetPasswordSchema = z.object({
  identifier: z.string().trim().min(1, "Vui lòng nhập SĐT hoặc Email."),
  otpCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Mã OTP phải gồm đúng 6 chữ số."),
  newPassword: z
    .string()
    .min(6, "Mật khẩu mới cần ít nhất 6 ký tự.")
    .max(100, "Mật khẩu mới tối đa 100 ký tự."),
});

export type ResetPasswordResult =
  | { ok: true; account: PublicCustomerAccount }
  | { ok: false; status: number; error: string; otpId?: string | null };

export async function resetCustomerPasswordWithOtp(
  db: AppDatabase,
  rawInput: unknown,
  now: Date = new Date(),
): Promise<ResetPasswordResult> {
  const parsed = resetPasswordSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: parsed.error.issues[0]?.message ?? "Thông tin đặt lại chưa hợp lệ.",
    };
  }

  const account = await findAccountByIdentifier(db, parsed.data.identifier);
  if (!account) {
    return {
      ok: false,
      status: 400,
      error: "Mã OTP không đúng hoặc đã hết hạn.",
    };
  }

  const [otpRow] = await db
    .select()
    .from(passwordResetOtps)
    .where(
      and(
        eq(passwordResetOtps.customerAccountId, account.id),
        isNull(passwordResetOtps.consumedAt),
        gt(passwordResetOtps.expiresAt, now),
      ),
    )
    .orderBy(desc(passwordResetOtps.createdAt))
    .limit(1);

  if (!otpRow || !verifyPin(parsed.data.otpCode, otpRow.otpHash)) {
    return {
      ok: false,
      status: 400,
      error: "Mã OTP không đúng hoặc đã hết hạn.",
      otpId: otpRow?.id ?? null,
    };
  }

  const nextHash = hashPin(parsed.data.newPassword);
  const changed = await db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(passwordResetOtps)
      .set({ consumedAt: now })
      .where(and(
        eq(passwordResetOtps.id, otpRow.id),
        isNull(passwordResetOtps.consumedAt),
        gt(passwordResetOtps.expiresAt, now),
      ))
      .returning({ id: passwordResetOtps.id });
    if (!claimed) return false;

    await tx
      .update(customerAccounts)
      .set({ passwordHash: nextHash })
      .where(eq(customerAccounts.id, account.id));
    return true;
  });
  if (!changed) {
    return { ok: false, status: 400, error: "Mã OTP không đúng hoặc đã hết hạn." };
  }

  return {
    ok: true,
    account: {
      id: account.id,
      displayName: account.displayName,
      phone: account.phone,
      email: account.email ?? null,
      createdAt: account.createdAt.toISOString(),
    },
  };
}

export async function burnPasswordResetOtp(
  db: AppDatabase,
  otpId: string,
  now: Date = new Date(),
): Promise<void> {
  await db
    .update(passwordResetOtps)
    .set({ consumedAt: now })
    .where(eq(passwordResetOtps.id, otpId));
}

export interface CustomerOrderHistoryItem {
  id: string;
  pickupCode: string;
  businessDate: string;
  orderChannel: OrderChannel;
  status: OrderStatus;
  amountVnd: number;
  isPriceEstimate: boolean;
  jobCount: number;
  createdAt: string;
}

export async function getCustomerOrdersHistory(
  db: AppDatabase,
  customerAccountId: string,
): Promise<CustomerOrderHistoryItem[]> {
  const rows = await db
    .select({
      id: orders.id,
      pickupCode: orders.pickupCode,
      businessDate: orders.businessDate,
      orderChannel: orders.orderChannel,
      status: orders.status,
      estimatedPriceVnd: orders.estimatedPriceVnd,
      finalPriceVnd: orders.finalPriceVnd,
      isPriceEstimate: orders.isPriceEstimate,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .where(eq(orders.customerAccountId, customerAccountId))
    .orderBy(desc(orders.createdAt))
    .limit(30);

  if (rows.length === 0) return [];

  const orderIds = rows.map((r) => r.id);
  const jobRows = await db
    .select({ orderId: printJobs.orderId })
    .from(printJobs)
    .where(inArray(printJobs.orderId, orderIds));

  const jobCountByOrder = new Map<string, number>();
  for (const job of jobRows) {
    jobCountByOrder.set(
      job.orderId,
      (jobCountByOrder.get(job.orderId) ?? 0) + 1,
    );
  }

  return rows.map((row) => ({
    id: row.id,
    pickupCode: row.pickupCode,
    businessDate: row.businessDate,
    orderChannel: row.orderChannel,
    status: row.status,
    amountVnd: row.finalPriceVnd ?? row.estimatedPriceVnd,
    isPriceEstimate: row.isPriceEstimate && row.finalPriceVnd === null,
    jobCount: jobCountByOrder.get(row.id) ?? 0,
    createdAt: row.createdAt.toISOString(),
  }));
}
