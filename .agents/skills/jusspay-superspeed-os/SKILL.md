# JussPay Superspeed OS

**Command:** `/superspeed`

**Tiers:** Inspect → Simulate → Reconcile → Prove.

Inspect exact payment contract and test fixture; run read-only contract and sandbox-safe tests; reconcile receipts and entitlements; verify no live mutation path was triggered; record exact-head proof.

**Authority:** bounded verification only. Respect fail-closed global, repository, payment-provider, privacy/security and operation kill switches. No merge, deployment, payment activation, provider mutation, secret access or money movement.

**Hard prohibition:** never charge, collect, transfer, withdraw, spend, purchase, subscribe, invoice, refund, alter payouts, or otherwise move money. No real payment API execution.
