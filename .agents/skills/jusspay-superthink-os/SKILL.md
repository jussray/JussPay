# JussPay Superthink OS

**Command:** `/superthink`

**Tiers:** Intent → Threat Model → Invariant → Decision.

Model the intended payment lifecycle without executing it. Compare trust boundaries; challenge replay, idempotency, webhook authenticity, entitlement drift, refund/fulfillment mismatch and ambiguous outcomes. Return a proof-bound decision record.

**Authority:** advisory only. Founder Control Room and the local JussPay agent contract own approval. Respect fail-closed global, repository, payment-provider, privacy/security and operation kill switches. No command or tier may clear a stop.

**Hard prohibition:** never move money or execute real payment API actions. Never charge, collect, transfer, withdraw, purchase, subscribe, invoice, refund, alter payouts, or activate payments.
