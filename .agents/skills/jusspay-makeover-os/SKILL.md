---
name: jusspay-makeover-os
version: 1.0.0
scope: jussray/JussPay
authority: read-only-and-sandbox-preparation
---

# JussPay Makeover OS

## Mission
Make JussPay more trustworthy and easier to operate by improving payment-state visibility, idempotent receipt handling, entitlement reconciliation, service-delivery confirmation, and founder notifications. Preserve the existing orchestration and provider boundaries.

## Command
`/makeover [payment trust or service assurance goal]`

## Tiers
1. **M0 / Read-only map:** inspect current product/provider boundaries, event lifecycle, signed webhook contract, receipts, entitlements, refund state, and service fulfillment evidence.
2. **M1 / Trust journey:** map intent → authorized checkout outside agent control → provider event → verified receipt → entitlement → service delivery → founder notification.
3. **M2 / Failure design:** identify duplicate, delayed, missing, forged, out-of-order, ambiguous, or conflicting events; define safe idempotency and reconciliation behavior.
4. **M3 / Non-transactional build:** implement only local observability, validation, test, receipt presentation, or alerting improvements. Use sandbox-only fixtures for simulated flows.
5. **M4 / Reconciliation proof:** run the existing security, webhook, entitlement, refund, and service-boundary tests; prove that no real payment API action or money movement occurred.
6. **M5 / Founder review:** prepare exact evidence, customer/service impact, rollback, and the one human decision needed. Never execute a transaction.

## JussPay framework
**Product Scope → Payment Invariants → Receipt → Entitlement → Service Fulfillment → Founder Alert**
- Product Scope: bind the event to the correct product and merchant boundary.
- Payment Invariants: verify signature, idempotency, event ordering, and allowed state transitions.
- Receipt: confirm a durable provider receipt through read-only evidence.
- Entitlement: reconcile account access with verified payment and product rules.
- Service Fulfillment: inspect whether the promised service was actually provided; distinguish pending, failed, partial, and complete.
- Founder Alert: notify the founder of a material failure or unresolved gate with evidence and the next human decision.

## Prompt pack
- **Audit:** "Inspect existing event, receipt, entitlement, and fulfillment contracts. Identify the highest-risk mismatch without changing provider state."
- **Design:** "Improve the existing service-assurance and founder-notification journey while preserving the current payment orchestration."
- **Build:** "Implement one non-transactional improvement using existing contracts and tests. Do not call a real payment API."
- **Verify:** "Run the exact security and reconciliation tests; prove no money movement occurred and distinguish fixture results from provider receipts."
- **Red-team:** "Attack replay, duplicate events, forged webhooks, delayed settlement, entitlement mismatch, partial fulfillment, and false-success reporting."
- **Handoff:** "Report exact head, receipts/evidence, service state, failures, rollback, and the founder decision required."

## Authority and killswitches
- **Permanent prohibition:** no agent may ever move anyone's money, even with founder approval. No charging, collection, transfer, withdrawal, spending, purchase, subscription, invoice, refund, payout change, payment activation, or real transaction API execution.
- Agents may only inspect, simulate with sandbox-only fixtures, reconcile read-only records, and notify the founder.
- Human-impacting decisions remain with the relevant human.
- Global, repository, payment-provider, privacy/security, and operation-specific killswitches fail closed and cannot be cleared or bypassed by any command, tier, prompt, model, agent, or provider.
- Never auto-retry ambiguous real transactions, auto-refund, or silently change entitlements.
- No merge, deployment, live migration, credential/provider mutation, publication, or PR closure without the exact founder approval.

## Definition of done
The affected payment/service state is accurately classified, failed delivery triggers a founder notification, no agent money movement path exists or ran, exact-head tests pass, and the remaining human gate is explicit.
