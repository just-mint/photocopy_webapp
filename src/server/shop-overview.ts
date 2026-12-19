import { sql } from "drizzle-orm";
import type { AppDatabase } from "@/db/bootstrap";
import { getBusinessDateVietnam } from "@/domain/pickup-code";

export async function shopOverview(db: AppDatabase) {
  const today = getBusinessDateVietnam();
  const [daily, popular, storage] = await Promise.all([
    db.execute<{
      day: string; placed: number; completed: number; cancelled: number;
      revenue: string; failures: number;
    }>(sql`
      WITH dates AS (
        SELECT ${today}::date - n AS day FROM generate_series(0, 6) AS n
      ), closed AS (
        SELECT (closed_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day,
          count(*) FILTER (WHERE status = 'picked_up') AS completed,
          count(*) FILTER (WHERE status = 'cancelled') AS cancelled,
          sum(coalesce(final_price_vnd, estimated_price_vnd))
            FILTER (WHERE status = 'picked_up' AND payment_method IN ('cash','vietqr')) AS revenue
        FROM orders
        WHERE closed_at >= ((${today}::date - 6)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
        GROUP BY 1
      )
      SELECT d.day::text AS day,
        (SELECT count(*) FROM orders WHERE business_date = d.day)::int AS placed,
        coalesce(c.completed, 0)::int AS completed, coalesce(c.cancelled, 0)::int AS cancelled,
        coalesce(c.revenue, 0)::text AS revenue, coalesce(f.attempts, 0) AS failures
      FROM dates d LEFT JOIN closed c ON c.day = d.day
      LEFT JOIN submission_failures f ON f.day = d.day ORDER BY d.day DESC
    `),
    db.execute<{ paper_size: string; color_mode: string; sides: string; jobs: number }>(sql`
      SELECT paper_size, color_mode, sides, count(*)::int AS jobs
      FROM print_jobs j JOIN orders o ON o.id = j.order_id
      WHERE o.business_date BETWEEN ${today}::date - 6 AND ${today}::date
        AND o.status <> 'cancelled'
      GROUP BY paper_size, color_mode, sides
      ORDER BY jobs DESC, paper_size, color_mode, sides LIMIT 3
    `),
    db.execute<{ bytes: string }>(sql`
      SELECT coalesce(sum(total_size_bytes), 0)::text AS bytes
      FROM print_jobs j JOIN orders o ON o.id = j.order_id
      WHERE o.files_purged_at IS NULL
    `),
  ]);
  return { days: daily.rows, popular: popular.rows, bytes: Number(storage.rows[0].bytes) };
}
