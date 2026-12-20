import { formatVnd, selectVolumeTier, type OrderQuote, type PricingRulesConfig } from "@/domain/pricing";
import type { PrintJobSpec } from "@/domain/types";

type Job = Pick<PrintJobSpec, "copies" | "paperSize" | "colorMode">;

export function QuoteBreakdown({ quote, jobs, rules, remote }: {
  quote: OrderQuote;
  jobs: Job[];
  rules: PricingRulesConfig;
  remote: boolean;
}) {
  const pending = quote.jobQuotes.some(line => line.totalSheets === null);
  const deposit = remote && quote.requiresDeposit ? quote.estimatedPriceVnd : 0;
  const adjustment = quote.estimatedPriceVnd - quote.rawTotalVnd;
  return (
    <div className="mt-3 border-t border-dashed pt-2 text-sm tabular-nums">
      <details>
        <summary className="cursor-pointer font-bold">Chi tiết chi phí</summary>
        {quote.jobQuotes.map((line, i) => {
          const job = jobs[i];
          const base = selectVolumeTier(rules.paperRates, job.paperSize, job.colorMode, 1);
          const fullPrice = ((line.simplexSheetsPerCopy ?? 0) * base.simplexRateVnd +
            (line.duplexSheetsPerCopy ?? 0) * base.duplexRateVnd) * job.copies;
          const printing = line.printingCostPerCopyVnd * job.copies;
          const savings = Math.max(0, fullPrice - printing);
          return (
            <div key={i} className="my-3 space-y-1">
              <p className="font-bold">Mục {i + 1} · {job.copies} bản · {line.totalSheets === null ? "Chờ báo giá" : formatVnd(line.jobPriceVnd)}</p>
              {line.totalSheets === null ? (
                <p>Chưa rõ số trang. Chưa tính tiền in cho mục này.</p>
              ) : (
                <p>In {line.totalSheets} tờ · {formatVnd(printing)}</p>
              )}
              {savings > 0 && <p>Đã giảm {formatVnd(savings)} theo số lượng so với giá in một tờ.</p>}
              <p>Bìa · {formatVnd(line.coverFeePerCopyVnd * job.copies)}</p>
              <p>Gia công · {formatVnd(line.finishingFeePerCopyVnd * job.copies)}</p>
            </div>
          );
        })}
        {!pending && adjustment !== 0 && <p>Điều chỉnh do làm tròn hoặc mức tối thiểu · {formatVnd(adjustment)}</p>}
      </details>
      {pending ? (
        <p className="mt-2">Chưa đủ số trang để tính tổng tiền và tiền cọc. Chờ quầy xác nhận giá.</p>
      ) : deposit > 0 ? (
        <p className="mt-2">Cọc dự kiến · {formatVnd(deposit)}. Nếu chuyển đủ và giá không đổi, bạn không cần trả thêm.</p>
      ) : (
        <p className="mt-2">Dự kiến trả tại quầy · {formatVnd(quote.estimatedPriceVnd)}</p>
      )}
      {!pending && quote.isPriceEstimate && <p className="text-xs">Quầy sẽ xác nhận lại giá và số tiền còn lại.</p>}
    </div>
  );
}
