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

## Portfolio app subscription rollout

- Candidate based on `5d4c0dd5f0e7cf3b94e604bb9799d210dbed93bf`. The shared authenticated offer path and synthetic quote, checkout, first invoice and entitlement checks cover Chief, Think Tank, SOL and FCR. PromptOS keeps its existing separate Sites authentication path.
- Live Stripe merchant readback on 2026-12-04 UTC: charging and payouts disabled, account details marked unsubmitted, provider reason `requirements.pending_verification`. Production enrollment remains unverified. No provider settings were changed.
- Next action: bind each app's verified account to its own approved plan and enforce its product entitlement on paid routes. Run a deployed Stripe test-mode quote-to-webhook and app-access check before enabling the equivalent live plan. Keep storefronts and exempt unfinished games outside the rollout.

## 2026-12-01: central merchant routing candidate

- Verified source baseline: `07185ff2bdc6512042568bcb0690625fb298f873`. Three local negative cases reproduced cross-merchant sandbox configuration before this fix; the full suite passed after the guard. Retest with `npm run check && npm test`.
- A central server-side registry owns existing corporate and hair merchant attribution. Neither route can use the other's known merchant, and two test lanes in one Worker cannot claim the same account. TruthWeaver's existing proof and sandbox lanes reuse the core merchant pin. This does not enable any product, checkout, webhook or deployment.
- StoryEngine is a mapping only. Bip and Parent Bridge require a separately verified Stripe binding; original and suspected-duplicate hair accounts are held outside routing. No fallback or credential lookup from untrusted inputs. Point Pickup and GitHub Sponsors are excluded.
- Keep existing verified payment links and the registered Beauty webhook unchanged. A registered destination and a passing fixture are not proof of accepted provider delivery or durable order fulfillment. Before any new rollout, collect a redacted Beauty delivery receipt and demonstrate isolated Stripe test-mode delivery, refund handling and a single durable order after retry. Verify receipt transport separately from settlement.
- Rollback before deployment: drop this candidate. After an authorized deployment, use a reviewed reversal that preserves paused or approved state, credentials and the receipt chain; do not roll back onto a historically armed release. No production configuration, charges, external delivery or account changes were made during this local pass.

## 2026-12-04: production-ready catalog must have an eligible offer

- Source baseline: `2eddf32c9b028e958c1306139a0739c379798939`. Regression: the production configuration audit accepted a sandbox-only introductory plan, or a PromptOS plan without a required intro, as purchasable configuration. Both negative cases failed before the fix.
- The public catalog and read-only readiness script now use the same offer eligibility rule for this check. A sandbox-only plan does not make the live catalog ready or prevent another eligible product from passing the configuration check. Provider readiness, checkout, payments, permissions and release gates remain separate; this change does not enable billing.
- Local verification: syntax and public source-parity checks passed; 353 tests passed, zero skipped. Rollback: revert the isolated readiness correction; no migration or provider settings change is required.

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

## 2026-12-04: reconcile Exact Match sandbox with reviewed first-month policy

- Based on merged JussPay main `2cc28d0f666d50c19e00a73a8de58add2d9cc7ec`; reconciles the existing sandbox evidence branch at `a47304f44fd28669db8a3e611727faf6fa269386` without maintaining two independent first-month switches.
- Retains the reviewed `INTRODUCTORY_OFFERS_ENABLED` contract for new subscriptions, the independent default-off Exact Match sandbox and checkout gates, current pause handling, and the read-only exact $1 first-invoice and $19 renewal verifier. An offer with the wrong key, missing tax configuration, a shared coupon, or paused Exact Match enrollment cannot send a customer to checkout.
- Verification: `npm run check`; `npm test` passed 370 tests (0 skipped). Four new assertions failed on the unreconciled staging candidate before the corrections. No live Stripe event, charge, deployment, merchant configuration, or production flag was changed. Next: exact candidate hosted CI, review, and independently authorized sandbox provider invoice proof. Rollback: keep checkout paused and revert the review branch through normal Git history if required.

## 2026-12-04: account-offer / Exact Match candidate reconciliation

- Preserve both parents: the account-offer review branch and the newer main Exact Match sandbox invoice guards. Exact Match stays test-key-only, independently mapped, and paused unless the sandbox checkout switch is enabled. The quote route must respect the same eligibility check. Preserve single-product coupons and atomic initial redemption receipts with paid-through evidence.
- This is a source-only reconciliation for review; fresh exact-head hosted CI is required. Local repository execution was unavailable in this session. No provider credentials, payment switches, production deployment, or live payment changes are authorized.

## 2026-12-11: protected anonymous staging workflow draft

- Source baseline: `6bf7a9f1d1b1a23f82c621a9f2d7331dffb89752` (#81).
  The exact-main staging asset bundle passed a credential-free Wrangler dry run.
- The proposed workflow is manual, exact-main, and scoped to
  `jusspay-public-qa`. The existing immutable public HTML comparison remains
  unchanged. Authentication, payment, production routes, and production
  credentials are excluded.
- Before dispatch, land this workflow through review and verify the
  `jusspay-staging` environment and its independent approval, staging-only
  credential, account and expected Workers URL. Then verify the actual QA
  deployment and anonymous visual/browser parity. This is not evidence of
  authenticated staging or a production sign-in rollout.

## 2026-12-12: public release witness review

- PR #84, reviewed predecessor `1d1db88d46a07af6e044fa7d9a493f600148a508`: the read-only verifier now rejects overlapping Cloudflare routes outside the reviewed service for every probed path, while retaining unrelated checkout routes. Provider and session JSON reads have explicit byte limits and fail closed.
- Evidence is limited to repository checks until fresh exact-head CI and independent review. This change does not deploy the public Worker, prove account sign-in or checkout, or authorize billing.
- Provider readback confirmed the zone-wide alias exists. The exact-host witness now permits that lower-priority fallback when both routes use the same catch-all path; narrower alternate routes remain rejected. No Cloudflare routes were changed.


## 2026-12-13: StoryEngine mapping-only catalog integration candidate

- Source base: `fe86d75d7fbc08ef9790cfbe54c07d217bb033e4` (`jussray/JussPay/main`). Candidate: `feat/storyengine-mapped-only-catalog-20261213`, PR #89. All source changes are contained in the existing Worker catalog, its tests and README; no parallel billing authority or product identity store.
- StoryEngine's Juss & Co merchant mapping remains `lane: mapping-only` and `activationAuthorized:false`. Only the public catalogue display name `storyengine: StoryEngine` was added to `PRODUCTS`; no `PRODUCT_IDS`, price, entitlement, approved plan, merchant switch or route was added. The existing `plans()` merchant-lane guard rejects even a forged approved StoryEngine plan. Legacy and v1 checkout remain default-off.
- Tests authored for both catalogue versions, forged-plan refusal, disabled checkout and recognized-but-unpurchasable offers. Test-first source change followed by scoped implementation; hosted CI and independent review are **pending at checkpoint write**, not passed. Exact-head job status must be read back after any subsequent commit.
- Read-only Cloudflare provider evidence: Worker `jusspay` release binding matches main `fe86d75d7fbc08ef9790cfbe54c07d217bb033e4` and `/v1/*` is routed there; `PAYMENTS_ENABLED=false`, `STRIPE_LIVE=false`, `APPROVED_PLANS={}`. This is deployment/configuration evidence, not a customer payment or successful webhook proof.
- Juss & Co issue #124 has a sanitized cross-repository receipt. No email content, personally identifying customer information, credentials or private manuscript was copied into source.
- Next gates: exact-head `npm run check && npm test` and security CI; independent review; separately authorized exact-base/head merge. Before paid StoryEngine benefits, prove shared global identity, creator tenant boundaries, approved offer/refund/terms, Stripe test-mode webhook and StoryEngine-side entitlement enforcement. No production payments, deployments, provider configuration or Juss & Co site source were modified in this candidate.

## 2026-12-13: WooCommerce order reconciliation review

- Review parent `2be1c3899d4bb7438b7a4e6d3aa6cbf5fee04503`. The detached fixture found that delayed reconciliation contacted JussPay for cancelled/refunded/reassigned orders and that a failed WooCommerce completion still wrote a success note.
- Only JussPay orders still on hold may reconcile; only a successful WooCommerce completion with paid status records success. An unsuccessful completion uses the existing bounded retry path. The Verify workflow exercises an isolated PHP regression without credentials or network.
- Evidence scope: source and mocked checkout/order behavior only. Confirm hosted verification for the review head, then install on the dedicated WordPress staging site with test mode, verify actual payment and cancellation/retry behavior, and review through the protected lane. No payment activation or production deployment is implied.


## 2026-12-16: public navigation and account wiring candidate

Six existing landing controls route through a dedicated navigation module when SITE_PUBLIC_NAV_ENABLED=true. The locked immersive HTML is untouched. Public Explore, Pricing, Solutions and Support pages do not imply live billing, approved prices or an operating helpdesk. The account entry reuses the existing verified session route. Registration requires a separately opted-in SITE_ACCOUNT_REGISTRATION_ENABLED and confirmed identity provider; it never adopts a signup session. Founder authorization remains server-side and requires the existing verified immutable subject and MFA. The anonymous navigation preview manifest is separate from the original exact-parity QA target. Before any production promotion, verify browser behavior, independently approve the new response contract, provision the verified auth provider and founder identity privately, and run exact-head CI. No live billing activation is part of this change.

## 2026-12-17: TruthWeaver sandbox Checkout response binding

- Tested against JussPay main `ee1b8a79774626f9204ac30311d67704235ce5dc`. A mocked same-price Stripe session with unrelated metadata was accepted before the fix. The server now rejects a response whose metadata does not match the account, verified user, analysis, offer, SKU and attempt sent in that request.
- Local regression coverage uses mocked Stripe responses. Hosted exact-head checks, independent review, an isolated sandbox deployment and an actual test-mode transaction are separate pending proof. No production payments, credentials, origins, routes or Cloudflare bindings were changed.

## 2026-12-17: exact-source identity for anonymous public QA (candidate)

- Source baseline: `ee1b8a79774626f9204ac30311d67704235ce5dc`. The existing QA check could accept a preview with matching HTML from a stale commit. The protected workflow now stamps only the isolated staging Worker and the parity CLI requires its matching commit stamp from the anonymous GET response. Missing or stale stamps and incorrect QA origins fail closed.
- Two new regression groups failed on the baseline. The candidate passed `npm run check` and 553 tests, none skipped. This is not a hosted or production checkout receipt.
- Scope: public QA only, separate from WooCommerce and core checkout. No service bindings, flags, payment settings, or host routes changed. Rollback is a reviewed reversal of this source-only candidate. Next: independent review, exact hosted checks, and authorized QA deployment with runtime verification.

## 2026-12-19 UTC: artist payout check candidate

Base: 601f9496744d9f56110fa1436ff0329cf9cad9a0. Adds an editable, local-only USD single-settlement demo at /payout-check in the asset-based public site candidate. Expected and received values use integer cents. Optional explicit dates do not establish payment status; a missing received amount is unverified. No upload, network submission, account, Stripe, receipt, billing or activation changes. The locked immersive homepage is unchanged.

Proof: synthetic $3,935 fixture matches, $3,500 reports $435 variance, fractional split and recoupment cases pass; matching currency, bounded percentages, confirmed terms, and valid dates are required. Next: reviewed exact candidate, isolated public staging browser and root parity proof, then separately authorized release that preserves the existing live immersive Worker. No data migration; rollback reverses only the isolated calculator route and assets.

## 2026-12-21: preserve core enablements during release

- PR #109's prior direction put the production enablements in version
  control. The candidate instead omits `STRIPE_LIVE`, `PAYMENTS_ENABLED` and
  `PROMPTOS_SITE_BILLING_ENABLED` from production deploy vars and requires
  Wrangler to preserve dashboard-managed variables. The release stamp rejects
  either an ON or OFF hardcode for those keys.
- Preview checkout stays off. Both introductory switches stay off in both
  environments, the approved plan catalog remains empty, and JBH payment
  guards remain unchanged. No settings or provider authority change in this
  candidate. Before any protected production release, independently verify
  an isolated provider readback proves preserved ON and OFF values.
