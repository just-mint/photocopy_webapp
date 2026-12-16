import { desc, eq } from "drizzle-orm";
import Link from "next/link";
import { CounterShell } from "@/components/CounterShell";
import { getReadyDb } from "@/db";
import { orderFeedback, orders, shopSettings } from "@/db/schema";

export const dynamic = "force-dynamic";

export default async function FeedbackPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const requested = Number((await searchParams).page);
  const page =
    Number.isInteger(requested) && requested > 0 && requested <= 1_000_000
      ? requested
      : 1;
  const { db } = await getReadyDb();
  const [[shop], rows] = await Promise.all([
    db
      .select({ name: shopSettings.shopName })
      .from(shopSettings)
      .where(eq(shopSettings.id, 1)),
    db
      .select({
        id: orderFeedback.orderId,
        stars: orderFeedback.stars,
        comment: orderFeedback.comment,
        code: orders.pickupCode,
        date: orders.businessDate,
      })
      .from(orderFeedback)
      .innerJoin(orders, eq(orders.id, orderFeedback.orderId))
      .orderBy(desc(orderFeedback.createdAt), desc(orderFeedback.orderId))
      .limit(21)
      .offset((page - 1) * 20),
  ]);

  return (
    <CounterShell activeTab="reports" shopName={shop?.name ?? "Photocopy 115"}>
      <section className="paper-card space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link
              href="/counter/reports"
              className="text-xs font-semibold text-[#2B5B84] hover:underline"
            >
              ← Quay lại Tổng kết ngày
            </Link>
            <h1 className="mt-1 text-lg font-bold text-[#18181B]">
              Đánh giá riêng của khách
            </h1>
          </div>
          <span className="font-mono text-xs text-[#57534E]">Trang {page}</span>
        </div>

        {!rows.length ? (
          <p className="rounded-lg border border-dashed border-[#E6E2DA] bg-[#FAF8F4] p-6 text-center text-sm text-[#57534E]">
            Chưa có đánh giá ở trang này.
          </p>
        ) : null}

        <div className="divide-y divide-[#E6E2DA]">
          {rows.slice(0, 20).map((row) => (
            <article className="py-3.5 first:pt-1" key={row.id}>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="border border-[#241917] bg-[#E8C252] px-2 py-0.5 font-mono text-xs font-bold text-[#241917]">
                  {row.stars}/5 ★
                </span>
                <h2 className="font-mono font-bold text-[#18181B]">
                  Đơn {row.code}
                </h2>
                <span className="font-mono text-xs text-[#57534E]">
                  · {row.date}
                </span>
              </div>
              {row.comment ? (
                <p className="mt-2 whitespace-pre-wrap break-words rounded-lg border border-[#E6E2DA] bg-[#FAF8F4] px-3 py-2 text-sm text-[#18181B]">
                  {row.comment}
                </p>
              ) : null}
            </article>
          ))}
        </div>

        <nav className="flex flex-wrap items-center gap-3 border-t border-[#E6E2DA] pt-4 text-xs">
          {page > 1 ? (
            <Link
              href={`/counter/reports/feedback?page=${page - 1}`}
              className="pixel-btn-sm bg-[#FFFDF8] px-3 py-1.5 font-bold text-[#241917] hover:bg-[#F6EFE2]"
            >
              ← Mới hơn
            </Link>
          ) : null}
          <span className="font-mono text-[#57534E]">Trang {page}</span>
          {rows.length > 20 ? (
            <Link
              href={`/counter/reports/feedback?page=${page + 1}`}
              className="pixel-btn-sm bg-[#FFFDF8] px-3 py-1.5 font-bold text-[#241917] hover:bg-[#F6EFE2]"
            >
              Cũ hơn →
            </Link>
          ) : null}
        </nav>
      </section>
    </CounterShell>
  );
}
