# JussPay payment safety and migration contract

Status: **CORE SUBSCRIPTION SOURCE CONFIG FAIL-CLOSED / PROVIDER AND PRODUCTION RUNTIME NOT VERIFIED / PROMPTOS $1 FIRST-MONTH PRICING APPROVED / CHECKOUT ACTIVATION NOT AUTHORIZED** (source reviewed on `main` at `50f6edb031238a991a84e9779c342511f321e0fc`, 2026-12-19).

This document is a review and implementation gate, not evidence that JussPay processes payments. Versioned configuration is not a substitute for a live provider readback.

## Current source evidence (2026-12-19, `50f6edb`)
- `wrangler.jsonc` declares core `STRIPE_LIVE=false`, `PAYMENTS_ENABLED=false`, `APPROVED_PLANS={}`, `INTRODUCTORY_OFFERS_ENABLED=false`, and `LIVE_INTRODUCTORY_OFFERS_ENABLED=false` in the production vars block. The preview block also keeps payment and introductory-offer flags false.
- The separate JBH lane has `JBH_ORDERS_ENABLED=true` and `JBH_STRIPE_LIVE=true` in versioned config, while `JBH_LIVE_CHARGES_APPROVED=false`; private approval and emergency-state checks remain authoritative. This is not authorization to charge.
- Checkout, portal, entitlement, webhook, and gated order/subscription routes exist in source. Their presence does not prove the deployed Worker, bindings, Stripe account, webhook, checkout, payment, receipt persistence or fulfillment.
- Production provider readback, real sandbox checkout, signed webhook delivery, and app entitlement delivery are not verified by this source inspection.
- Founder-approved PromptOS pricing includes $1 USD plus applicable tax once for the first calendar month of eligible new account use, followed by the selected recurring tier only with separate, explicit renewal consent. The approved ladder is Everyday $6.99/month, Pro $12.99/month, Business $29.99/month subject to verified team/governance functionality, and Enterprise by contact. Pricing approval is not live activation: keep introductory-offer and payment switches false pending exact provider, tax, terms, account-bound entitlement, renewal, cancellation, independent review and founder release evidence. Do not extend PromptOS pricing to another product without its own approved terms. This clarifies pricing scope, not production readiness.

## Authority and separation
- Authoritative source: `jussray/JussPay`. Keep the parent `jussray/jussray` website independent.
- Keep existing Shopify storefronts and their checkout, merchant accounts, and product catalogs unchanged.
- **Founder ruling 2026-11-17:** JussPay also hosts a separate JBH hair-and-beauty order lane (`src/jbh-orders.mjs`) sold by the **Juss Ray Beauty Co** Stripe account (`acct_1TfbELRp7J40bCrl`), never by the Juss&Co account. It has its own secrets, webhook secret, account binding and Durable Object (`JbhOrderBook`), is OFF by default (`JBH_ORDERS_ENABLED`), and is sandbox-only in this version. It does not change the Shopify store, its checkout or its catalog.
- **Founder decision supplied 2026-11-29:** supersedes the sandbox-only clause above for the production mode flag. Keep production `JBH_STRIPE_LIVE=true` and isolated preview/test mode `false`. Live purchases still require independently administered approval and emergency-state checks in `src/jbh-live-policy.mjs`, plus all other applicable release and fulfillment gates. This record authorizes no live charge.
- Do not infer that a central reporting dashboard authorizes fund pooling, payout routing, or a shared merchant of record.
- Founder Control Room may receive minimized, redacted verification receipts, not payment secrets or raw customer information.
- Marketplace/Stripe Connect, subscriptions, and Cloudflare x402/Pay Per Crawl are future, separately gated integrations.

## JBH checkout authority: agent handoff and release checks

- **Do not restore the legacy live approval check.** Keep `JBH_LIVE_CHARGES_APPROVED=false` in versioned config as a safe fallback for old code; it is not the source of approval for the current checkout. A routine release must not set, clear, or copy private operator approval.
- `src/jbh-live-policy.mjs` is the shared authority check for the JBH storefront route, the Durable Object, and owner preflight. It defaults to off unless both separately managed Cloudflare secrets (founder approval and emergency state) are explicitly valid in the JBH production context. Do not add these names to release config or promote preview/test values.
- Parallel tax, catalog, or release-readback changes must preserve this gate, the per-SKU vendor evidence, merchant/account match, and signed receipt rules. A control-plane secret name or the legacy flag is not evidence of effective checkout approval. Before any authorized launch, check the serving release and use the authenticated owner preflight; report only redacted results, never secret values.
- Verify on the reviewed candidate that a release leaves previously unset approval off, then rehearse a redeploy and pause on an isolated test Worker before trusting persistence. Do not arm production to prove this. Stop new sessions when paused; continue reconciling previously created sessions.
- Cloudflare version rollback can restore older bindings. Do not route traffic to a historically armed version. Prefer a reviewed forward release with paused checkout. If a rollback is required, independently verify its effective paused state before sending production traffic. Code approval, merge, deployment, and activation are distinct decisions.

## Source recovery before implementation
- Recover the **original** `jussco-dual-monetization-starter.zip` from the other conversation.
- Verify its SHA-256 equals `1429d87671b31f13e1e57d50a92fe10bab875561c6196752203325a063ccfc91`.
- Verify `src/worker.mjs` SHA-256 equals `81996033938d752325a219a92fd9ded252aba5e1ecd9b208ea0f679e5457c68c`.
- Verify `test/worker.test.mjs` SHA-256 equals `2e51a38876b050f7c0cbf3fca61f9de85e94f5ba2ab8bd1475c9513a5f821f59`.
- The original 7/7 report came from another conversation. On 2026-11-05 this repo's own suite passed 76/76 at `e14909d`, but the source-recovery hashes above were **not** re-verified in that run.
- Do not fabricate a replacement Worker, test suite, credentials, or passing receipts if source recovery fails.

## Required payment invariants

Founder-approved PromptOS pricing includes $1 USD plus applicable tax once for the first calendar month of eligible new account use, followed by the selected recurring tier only with separate, explicit renewal consent. The approved ladder is Everyday $6.99/month, Pro $12.99/month, Business $29.99/month subject to verified team/governance functionality, and Enterprise by contact. Pricing approval is not live activation: keep introductory-offer and payment switches false pending exact provider, tax, terms, account-bound entitlement, renewal, cancellation, independent review and founder release evidence. Do not extend PromptOS pricing to another product without its own approved terms. The month is account-bound and nonrepeatable; no default recurring subscription without informed selection and consent. Terms must disclose the applicable tax, exact due-now and subsequent pricing, charge date and cancellation before renewal. Test and live billing remain isolated. Manual service scopes remain separate; a written approved quote is required before payment.

PromptOS Sites can request an offer, checkout, and membership at `/v1/promptos/offer`, `/v1/promptos/checkout`, and `/v1/promptos/membership`. The JussPay Worker needs the route, a dedicated `PROMPTOS_SITE_BILLING_KEY` matched by the Sites `PROMPTOS_ENTITLEMENTS_KEY`, and the approved `PROMPTOS_SITE_BILLING_ORIGIN`. Sites `PROMPTOS_ENTITLEMENTS_ORIGIN` must point to that Worker. The bridge uses distinct Sites subjects. Existing billing accounts need an independently verified linking process before migration. `PROMPTOS_SITE_BILLING_ENABLED` and `LIVE_INTRODUCTORY_OFFERS_ENABLED` default off pending provider and release verification.
1. Checkout creation must use a server-owned product/price catalog. Never trust client-supplied amount, currency, price, account, or merchant.
2. Verify Stripe webhook signatures using the exact raw request body and a secret stored outside the repository.
3. Fulfill only a paid, verified session, including asynchronous payment success. Never fulfill from the redirect/success page.
4. Reconcile Stripe session ID, account, customer, purchase ID, expected price/product, currency, and total paid before granting access. Mismatches must fail closed and generate a non-sensitive receipt.
5. Make webhook processing idempotent and transaction-safe; duplicate and reordered events must not grant duplicate entitlements.
6. Do not expose a usable API credential before verified payment. Implement authenticated credential recovery, rotation, and revocation.
7. Support refunds, disputes, payment failures, and cancellations with auditable entitlement policies before launch.
8. The paid endpoint must return a genuine authorized product, not placeholder content.
9. Isolate each merchant, customer, and product; enforce authorization and rate limits.
10. Default all checkout/fulfillment switches to OFF. No live Stripe API keys, live charges, DNS changes, migrations, or deployments without separate release approval.

## Verification matrix
- Static/syntax checks and focused unit tests: valid purchase, wrong amount, wrong currency, wrong product, wrong merchant, unsigned/invalid signature, unpaid session, async success/failure, duplicate and out-of-order events, recovery and revocation.
- Stripe isolated sandbox: actual Checkout Session, signed webhook delivery, payment status reconciliation, refund and dispute simulation, no live charges.
- Cloudflare preview: actual Worker + D1 migration, concurrent webhook replay and idempotency.
- Browser: checkout initiation, redirect, return without fulfillment, paid entitlement readback, failure and recovery paths.
- Release: exact-head CI, independent security review, merchant-account selection, secrets review, owner approval, production rollback plan.

## Evidence and rollback
Use `REALITY / FIX / PROOF / RISK / ROLLBACK / NEXT GATE`. Record exact repository SHA, test command and output, source hashes, provider mode, and whether runtime was actually observed. A green mocked test is not a paid transaction. Rollback this documentation-only branch by deleting it or reverting its commit; it has no runtime effects.
