// Older orders only recorded a flag. Never infer a transfer from a mutable quote.
export function balanceFor(totalVnd: number, order: {
  depositPaid: boolean;
  depositAmountVnd?: number | null;
}) {
  const paid = order.depositPaid ? order.depositAmountVnd : 0;
  if (paid == null) return { needsReview: true, dueVnd: 0, refundVnd: 0 };
  return {
    needsReview: false,
    dueVnd: Math.max(0, totalVnd - paid),
    refundVnd: Math.max(0, paid - totalVnd),
  };
}
