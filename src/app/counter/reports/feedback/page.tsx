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
      <section className="pixel-card space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link
              href="/counter/reports"
              className="text-xs font-semibold text-[#176347] hover:underline"
            >
              ← Quay lại Tổng kết ngày
            </Link>
            <h1 className="mt-1 text-lg font-bold text-[#291B16]">
              Đánh giá riêng của khách
            </h1>
          </div>
          <span className="font-mono text-xs text-[#685046]">Trang {page}</span>
        </div>

        {!rows.length ? (
          <p className="border-2 border-dashed border-[#291B16]/30 bg-[#FFF3D9] p-6 text-center text-sm text-[#685046]">
            Chưa có đánh giá ở trang này.
          </p>
        ) : null}

        <div className="divide-y-2 divide-[#291B16]/15">
          {rows.slice(0, 20).map((row) => (
            <article className="py-3.5 first:pt-1" key={row.id}>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="border-2 border-[#291B16] bg-[#FFC83D] px-2 py-0.5 font-mono text-xs font-bold text-[#291B16]">
                  {row.stars}/5 ★
                </span>
                <h2 className="font-pixel font-bold text-[#B9231B]">
                  Đơn {row.code}
                </h2>
                <span className="font-mono text-xs text-[#685046]">
                  · {row.date}
                </span>
              </div>
              {row.comment ? (
                <p className="mt-2 whitespace-pre-wrap break-words border-2 border-[#291B16] bg-[#FFF3D9] px-3 py-2 text-sm text-[#291B16]">
                  {row.comment}
                </p>
              ) : null}
            </article>
          ))}
        </div>

        <nav className="flex flex-wrap items-center gap-3 border-t-2 border-dashed border-[#291B16]/25 pt-4 text-xs">
          {page > 1 ? (
            <Link
              href={`/counter/reports/feedback?page=${page - 1}`}
              className="pixel-btn-sm bg-[#FFFCF2] px-3 py-1.5 font-bold text-[#291B16] hover:bg-[#FFF3D9]"
            >
              ← Mới hơn
            </Link>
          ) : null}
          <span className="font-mono text-[#685046]">Trang {page}</span>
          {rows.length > 20 ? (
            <Link
              href={`/counter/reports/feedback?page=${page + 1}`}
              className="pixel-btn-sm bg-[#FFFCF2] px-3 py-1.5 font-bold text-[#291B16] hover:bg-[#FFF3D9]"
            >
              Cũ hơn →
            </Link>
          ) : null}
        </nav>
      </section>
    </CounterShell>
  );
}
