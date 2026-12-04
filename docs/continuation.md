# JussPay continuation checkpoint

Last recorded: 2026-11-29 UTC. Revalidate against current refs before acting.

| Scope | State | Evidence |
| --- | --- | --- |
| Read-only readiness audit correction | Verified merged | PR #50, merge 03be35cc8516093b1479f560df1b9e6b81ad6054 |
| Regression and security CI | Verified at PR #50 tested merge candidate | 331 passed, 0 failed, 0 skipped; Actions runs 46226659345 and 46226659348 |
| Serving release | Previously observed | Release SHA 03be35cc8516093b1479f560df1b9e6b81ad6054; recheck latest serving version |
| Production billing configuration | Not verified ready | Prior readback showed missing core credentials and zero approved plans |
| Independent security scan | Unknown | No separate scan result established |
| Current main | Observed at checkpoint preparation | b4cd6b94d1ea6831fe689b5140872fca0ebd7346 |

## Next authorized action

Reconcile current main, PR checks and serving release. Investigate new project-scoped security or webhook delivery findings with read-only or synthetic test evidence; correct confirmed defects through reviewed PRs. Do not change the separate JBH payment lane or activate live charging.

## Update format

Record UTC date, scope, evidence references, exact revision, observed result, explicit unknowns, and next action. Deduplicate by repository/commit, run ID, or deployment ID. Record only non-sensitive repository evidence; keep email and Drive contents private. A checkpoint is not an authorization grant, credential store or substitute for tests.

## 2026-12-01: central merchant routing candidate

- Verified source baseline: `07185ff2bdc6512042568bcb0690625fb298f873`. Three local negative cases reproduced cross-merchant sandbox configuration before this fix; the full suite passed after the guard. Retest with `npm run check && npm test`.
- A central server-side registry owns existing corporate and hair merchant attribution. Neither route can use the other's known merchant, and two test lanes in one Worker cannot claim the same account. TruthWeaver's existing proof and sandbox lanes reuse the core merchant pin. This does not enable any product, checkout, webhook or deployment.
- StoryEngine is a mapping only. Bip and Parent Bridge require a separately verified Stripe binding; original and suspected-duplicate hair accounts are held outside routing. No fallback or credential lookup from untrusted inputs. Point Pickup and GitHub Sponsors are excluded.
- Keep existing verified payment links and the registered Beauty webhook unchanged. A registered destination and a passing fixture are not proof of accepted provider delivery or durable order fulfillment. Before any new rollout, collect a redacted Beauty delivery receipt and demonstrate isolated Stripe test-mode delivery, refund handling and a single durable order after retry. Verify receipt transport separately from settlement.
- Rollback before deployment: drop this candidate. After an authorized deployment, use a reviewed reversal that preserves paused or approved state, credentials and the receipt chain; do not roll back onto a historically armed release. No production configuration, charges, external delivery or account changes were made during this local pass.

## 2026-12-04: Exact Match Engine subscription sandbox candidate

- Core JussPay is the sole billing authority. Exact Match has a separate
  `exact_match` SKU and `exact_match.membership` entitlement, dispatched only
  in test mode with a test key. No reconciliation or reviewer authority is
  granted. Both Exact Match switches default off. No Stripe IDs are seeded.
- Require explicit agreement to $1 for the first month and $19 per month
  thereafter. The test-only coupon must apply once, to this product alone.
  A subscription status change cannot extend the paid-through period: the
  exact recurring paid invoice, price, quantity, tax status, and covered
  period must match. A nonmatching invoice grants no new time.
- Source base `2eddf32c9b028e958c1306139a0739c379798939`; the 356 local tests
  used simulated provider responses, not paid Stripe invoices. Runtime
  binding, actual sandbox customer sign-in, invoices, and payout are separate
  unverified gates. The Exact Match customer account source must be resolved
  before publishing or deployment. Do not substitute FCR's product ID.
- To pause new checkout after an approved sandbox deployment, turn off
  `EXACT_MATCH_SANDBOX_CHECKOUT_ENABLED` without disabling receipt processing.
  Preserve the paid-through records and holds. No live migration or traffic
  changes are part of this candidate.

### Read-only provider evidence check

Run `node scripts/verify-exact-match-sandbox-invoices.mjs` only against
the Juss & Co. Stripe test account, using a restricted test read key injected as
`EXACT_MATCH_STRIPE_TEST_READ_KEY` and the approved `STRIPE_API_VERSION`.
The exact observed IDs belong in `EXACT_MATCH_TEST_PRODUCT`,
`EXACT_MATCH_TEST_PRICE`, `EXACT_MATCH_TEST_SUBSCRIPTION`,
`EXACT_MATCH_TEST_FIRST_INVOICE`, and `EXACT_MATCH_TEST_RENEWAL_INVOICE`.
Never put key material, customer identity, or provider payloads into source,
logs, or the receipt. The script will not advance clocks, make a payment,
or claim the app checkout or entitlement path ran. Running against prepared
fixtures proves only the auditor behavior. Use separate receipts for the actual
checkout, webhook, independent release identity, and signed-in entitlement.

### Shared first-month enrollment policy (sandbox-only)

The optional `PORTFOLIO_FIRST_MONTH_POLICY=sandbox_required` setting tests
central enforcement for registered JussPay subscription products. Both catalog
availability and authenticated enrollment reject a missing $1 first-month
offer instead of falling back to the regular charge. Each app retains its
own approved recurring price and terms; the policy does not create prices,
plans, product mappings, Stripe objects, or entitlement overrides. Coupons
must target one product. Legacy test subscription order creation and checkout
cannot bypass this gate; previously recorded entitlements and one-time orders
remain separate. The unset or `off` setting leaves baseline behavior unchanged.

Test-only enrollment cannot run with live keys. No storefront, product
identity, guest usage quota, or game configuration is changed. Excluded
retail and unfinished-game lanes are not admitted to this subscription
registry. Products not yet integrated with JussPay remain unverified. Before
any live rollout, classify each application, test its public and signed-in
access limits, bind exactly its approved price and merchant, verify its actual
sandbox invoices, and separately implement and review the live checkout gate.
