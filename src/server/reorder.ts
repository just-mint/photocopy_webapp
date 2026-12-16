import { and, asc, desc, eq } from "drizzle-orm";
import type { AppDatabase } from "@/db/bootstrap";
import { orders, printJobs } from "@/db/schema";

export function recentPreferences(db: AppDatabase, accountId: string) {
  const recent = db.select({
    id: orders.id, date: orders.businessDate, code: orders.pickupCode,
    closedAt: orders.closedAt,
  }).from(orders)
    .where(and(eq(orders.customerAccountId, accountId), eq(orders.status, "picked_up")))
    .orderBy(desc(orders.closedAt), desc(orders.id)).limit(10).as("recent");

  // File-specific ranges, notes and object references stay with the old job.
  return db.select({
    date: recent.date, code: recent.code,
    settings: {
      copies: printJobs.copies, paperSize: printJobs.paperSize,
      colorMode: printJobs.colorMode, sides: printJobs.sides,
      coverType: printJobs.coverType, finishing: printJobs.finishing,
      pagesPerSide: printJobs.pagesPerSide, bindingGutter: printJobs.bindingGutter,
    },
  }).from(recent).innerJoin(printJobs, eq(printJobs.orderId, recent.id))
    .orderBy(desc(recent.closedAt), desc(recent.id), asc(printJobs.sortOrder));
}

export type RecentPreference = Awaited<ReturnType<typeof recentPreferences>>[number];
