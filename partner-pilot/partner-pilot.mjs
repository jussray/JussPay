// Cumulative estimate, not an authorization or a payout. Caller must reconcile provider receipts and approved terms.
export function commissionMinor({ collectedMinor, refundedMinor, basisPoints }) {
  if (![collectedMinor, refundedMinor, basisPoints].every(Number.isSafeInteger) || collectedMinor < 0 || refundedMinor < 0 || refundedMinor > collectedMinor || basisPoints < 0 || basisPoints > 10000) throw new RangeError('invalid_commission_inputs');
  return Number(BigInt(collectedMinor - refundedMinor) * BigInt(basisPoints) / 10000n);
}
