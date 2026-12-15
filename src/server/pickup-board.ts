import { asc, desc, eq, inArray } from "drizzle-orm";
import {
  CUSTOMER_ORDERS_COOKIE,
  maskCustomerName,
  maskPhoneLast3,
  matchesOrderAccessToken,
  parseCustomerOrdersCookie,
} from "@/auth/order-access";
import type { AppDatabase } from "@/db/bootstrap";
import { orders, shopSettings } from "@/db/schema";
import type { OrderStatus } from "@/domain/types";
import { canReadOrder, type CookieReader } from "./order-auth";

export type ActiveBoardStatus =
  | "queued"
  | "awaiting_deposit"
  | "printing"
  | "ready";

export interface PublicBoardItem {
  id: string;
  pickupCode: string;
  maskedCustomerName: string;
  phoneLast3: string;
  status: ActiveBoardStatus;
  createdAt: string;
  isOwnOrder: boolean;
}

export interface PickupBoardData {
  isOpen: boolean;
  ready: PublicBoardItem[];
  inProgress: PublicBoardItem[];
  updatedAt: string;
}

export interface RecentOwnOrderSummary {
  id: string;
  pickupCode: string;
  status: OrderStatus;
  createdAt: string;
}

const ACTIVE_STATUSES: ActiveBoardStatus[] = [
  "queued",
  "awaiting_deposit",
  "printing",
  "ready",
];

export async function getPickupBoardData(
  db: AppDatabase,
  cookieStore?: CookieReader,
): Promise<PickupBoardData> {
  const [[settings], activeRows] = await Promise.all([
    db
      .select({ isOpen: shopSettings.isOpen })
      .from(shopSettings)
      .where(eq(shopSettings.id, 1))
      .limit(1),
    db
      .select({
        id: orders.id,
        pickupCode: orders.pickupCode,
        customerName: orders.customerName,
        customerPhone: orders.customerPhone,
        accessTokenHash: orders.accessTokenHash,
        customerAccountId: orders.customerAccountId,
        status: orders.status,
        createdAt: orders.createdAt,
      })
      .from(orders)
      .where(inArray(orders.status, ACTIVE_STATUSES))
      .orderBy(asc(orders.createdAt)),
  ]);

  const ready: PublicBoardItem[] = [];
  const inProgress: PublicBoardItem[] = [];

  for (const row of activeRows) {
    const isOwnOrder = cookieStore
      ? await canReadOrder(cookieStore, row.id, row.accessTokenHash, row.customerAccountId)
      : false;

    const item: PublicBoardItem = {
      id: row.id,
      pickupCode: row.pickupCode,
      maskedCustomerName: maskCustomerName(row.customerName),
      phoneLast3: maskPhoneLast3(row.customerPhone),
      status: row.status as ActiveBoardStatus,
      createdAt: row.createdAt.toISOString(),
      isOwnOrder,
    };

    if (item.status === "ready") {
      ready.push(item);
    } else {
      inProgress.push(item);
    }
  }

  return {
    isOpen: settings?.isOpen ?? true,
    ready,
    inProgress,
    updatedAt: new Date().toISOString(),
  };
}

export async function getRecentAuthorizedOrders(
  db: AppDatabase,
  cookieStore: CookieReader,
): Promise<RecentOwnOrderSummary[]> {
  const cookieMap = parseCustomerOrdersCookie(
    cookieStore.get(CUSTOMER_ORDERS_COOKIE)?.value,
  );
  if (cookieMap.size === 0) {
    return [];
  }

  const candidateIds = Array.from(cookieMap.keys());
  const rows = await db
    .select({
      id: orders.id,
      pickupCode: orders.pickupCode,
      status: orders.status,
      accessTokenHash: orders.accessTokenHash,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .where(inArray(orders.id, candidateIds))
    .orderBy(desc(orders.createdAt));

  const verified: RecentOwnOrderSummary[] = [];
  for (const row of rows) {
    if (matchesOrderAccessToken(cookieMap.get(row.id), row.accessTokenHash)) {
      verified.push({
        id: row.id,
        pickupCode: row.pickupCode,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
      });
      if (verified.length >= 5) {
        break;
      }
    }
  }
  return verified;
}
