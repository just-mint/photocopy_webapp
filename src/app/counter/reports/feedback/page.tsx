import { desc, eq } from "drizzle-orm";
import Link from "next/link";
import { CounterShell } from "@/components/CounterShell";
import { getReadyDb } from "@/db";
import { orderFeedback, orders, shopSettings } from "@/db/schema";

export const dynamic = "force-dynamic";

export default async function FeedbackPage({ searchParams }: {
  searchParams: Promise<{ page?: string }>;
}) {
  const requested = Number((await searchParams).page);
  const page = Number.isInteger(requested) && requested > 0 && requested <= 1000000 ? requested : 1;
  const { db } = await getReadyDb();
  const [[shop], rows] = await Promise.all([
    db.select({ name: shopSettings.shopName }).from(shopSettings).where(eq(shopSettings.id, 1)),
    db.select({
      id: orderFeedback.orderId, stars: orderFeedback.stars, comment: orderFeedback.comment,
      code: orders.pickupCode, date: orders.businessDate,
    }).from(orderFeedback).innerJoin(orders, eq(orders.id, orderFeedback.orderId))
      .orderBy(desc(orderFeedback.createdAt), desc(orderFeedback.orderId))
      .limit(21).offset((page - 1) * 20),
  ]);
  return (
    <CounterShell activeTab="reports" shopName={shop?.name ?? "Photocopy 115"}>
      <section className="paper-card space-y-4 p-5">
        <Link href="/counter/reports" className="underline">← Báo cáo</Link>
        <h1 className="text-lg font-bold">Đánh giá của khách</h1>
        {!rows.length && <p>Chưa có đánh giá ở trang này.</p>}
        {rows.slice(0, 20).map(row => (
          <article className="border-t pt-3" key={row.id}>
            <h2 className="font-bold">{row.stars}/5 sao · Đơn {row.code} · {row.date}</h2>
            {row.comment && <p className="whitespace-pre-wrap break-words">{row.comment}</p>}
          </article>
        ))}
        <nav className="flex flex-wrap gap-4">
          {page > 1 && <Link href={`/counter/reports/feedback?page=${page - 1}`}>← Mới hơn</Link>}
          <span>Trang {page}</span>
          {rows.length > 20 && <Link href={`/counter/reports/feedback?page=${page + 1}`}>Cũ hơn →</Link>}
        </nav>
      </section>
    </CounterShell>
  );
}
