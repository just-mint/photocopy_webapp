import { desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  CUSTOMER_SESSION_COOKIE_NAME,
  verifyCustomerSessionToken,
} from "@/auth/customer-session";
import { hashPin, verifyPin } from "@/auth/pin";
import { getSessionSecret } from "@/auth/token-edge";
import type { AppDatabase } from "@/db/bootstrap";
import { customerAccounts, orders, printJobs } from "@/db/schema";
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

export const registerCustomerSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, "Vui lòng nhập tên hiển thị.")
    .max(60, "Tên tối đa 60 ký tự."),
  phone: phoneField,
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

  const [existing] = await db
    .select({ id: customerAccounts.id })
    .from(customerAccounts)
    .where(eq(customerAccounts.phone, parsed.data.phone))
    .limit(1);

  if (existing) {
    return {
      ok: false,
      status: 409,
      error:
        "Số điện thoại này đã được đăng ký. Vui lòng chuyển sang tab Đăng nhập.",
    };
  }

  const passwordHash = hashPin(parsed.data.password);
  const [inserted] = await db
    .insert(customerAccounts)
    .values({
      phone: parsed.data.phone,
      displayName: parsed.data.displayName,
      passwordHash,
    })
    .returning({
      id: customerAccounts.id,
      displayName: customerAccounts.displayName,
      phone: customerAccounts.phone,
      createdAt: customerAccounts.createdAt,
    });

  return {
    ok: true,
    account: {
      id: inserted.id,
      displayName: inserted.displayName,
      phone: inserted.phone,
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
    createdAt: row.createdAt.toISOString(),
  };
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
