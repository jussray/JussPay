# Engineering evidence log

## 2026-12-28 — sandbox one-time checkout customer binding
- Base: c9bca6440464d1633ba2283eea495bab931d9145. The existing one-time route omitted the authenticated subject and configured provider customer when creating the checkout session; new bound orders require matching provider readback before paid-state persistence.
- Smallest fix: use the existing BillingAccount customer reference and authenticated subject; verify configured sandbox account and customer ownership; keep the server-owned amount and existing idempotency key; reject mismatched customer/session/subject. Preserve legacy unbound historical receipts. All live gates and offer activation remain unchanged.
- Regression: nine isolated fixture tests fail on original source and pass on candidate. Existing affected suites 38/38; local repository snapshot suite 673/673, zero skips, isolated network namespace, no actual provider requests. Hosted CI, exact deployed version, merchant scope authorization and real settlement through JussPay remain unverified.
- Founder direction: all payments through JussPay; scope in writing first; no live switch or spend without explicit approval. Test fixtures are not production receipts.
- Rollback: revert the eventual reviewed commit using `git revert <merged-fix-commit>`; do not force-push or change payment switches.

## 2026-12-28 — FCR live entitlement projection guard
- Basis: exact JussPay main db2ba7c35657f8bee8e2a8f808ea7e44f935403b. Generic authenticated live FCR entitlement projection previously accepted legacy standard rows or generic introductory receipts that lack the existing FCR-specific provider, subject and paid-period proof; the protected bridge already rejected the former. Both now suppress or reject these legacy claims. Existing exclusive FCR receipt validation and sandbox policy remain unchanged.
- A legacy active FCR subscription still blocks duplicate checkout pending reconciliation; access rights cannot substitute for duplicate-billing detection. Other offers, public information, founder and unrelated free/safety lanes unchanged.
- Proof: exact isolated regression sequence 45/48 baseline →48/48 candidate, full exact native snapshot 674/674 tests, zero skips; fixture only. No live provider requests or account writes, payment activation, offer change or deployment. Rollback: separately reviewed revert, never enable checkout or weaken protected release.
- Independent-review follow-up: Woo checkout-proof also projected legacy live FCR row status directly. Keep the reconciliation row but return processing/no rights; refuse creation and catalog availability for nonexclusive live FCR checkout before provider I/O. Legacy live standard offer readiness is now explicitly unavailable; existing exclusive and sandbox paths remain supported. Legacy checkout history and account portal remain intact. New independent-review regression: v1 reproduces standard offer and Woo paid-projection failures (48/50); final complete local suite 677/677, zero skipped, network isolated. Runtime and review pending.
- Second independent-review follow-up: Woo's current intro-enabled predicate already denies all live generic offers, so no native live-offer bypass was demonstrated; add the shared FCR catalog predicate after the existing membership branch to prevent future policy drift. Injected widened-gate regression reproduces v2 (9/10), native live denial remains intact, and sandbox/offers plus existing membership reconciliation are covered. Final isolated full suite 680/680, zero skips; no provider calls outside local test fixtures.


## 2026-12-28 — public account reconnect regression (source-only)
- Current native main: db2ba7c35657f8bee8e2a8f808ea7e44f935403b. The account UI initially did not retry config on reconnect and could display stale verified identity after disconnect, including an in-flight response.
- Fix: bounded config-only reconnect generation and clear disconnected local state, retaining user-initiated reauthentication and existing server/session/billing/registration boundaries. Do not claim remote revocation.
- Exact local proof: 6/9 baseline with three new regression cases failing; 9/9 candidate pass and combined suite 676/676, zero skips, OS network-isolated. No browser/device, provider, authenticated signup, hosted CI or live deployment claim.
- Rollback: revert the eventual separately reviewed commit on the protected lane, without changes to billing, provider settings, account records or live switch.
- Founder direction: public signup and account functionality first, but each provider/account, tenant and payment gate remains separately verified.

## 2026-12-29 — founder-confirmed pricing policy clarification (source-only)
- Base exact native JussPay main `41f991f4187c4996221d6dbf9f0745259eaf8cfa`.
- Founder clarified the $1 offer is included. PromptOS only: one-time first calendar month per eligible new account, applicable tax, separately opted-in renewal tiers and product-specific gating. Replace stale blanket denial in README and safety gate; keep live switches off and existing payment/reconciliation implementation unchanged, no implied purchase availability. Manual services are written-scope first and distinct.
- Existing R4+ private candidate models actual account-bound trial/renewal requirements; this documentation correction does not import or activate it, does not claim provider or hosted runtime evidence. No provider/secret/route/account writes or price changes.
- Rollback: protected reviewed revert of documentation and test contract changes; never rollback to inaccurate current pricing messaging or arm a price.
- Exact full regression (same expanded tests against original source): 682/684 → 684/684, zero skips. Native npm run check passed. No actual provider requests; fixture-only verification, hosted evidence separate.

## 2026-12-29 — catalog pricing disclosure versus checkout eligibility
- Exact main `41f991f4187c4996221d6dbf9f0745259eaf8cfa`; the generic catalog previously exposed `introOffer` even when `purchaseStatus=unavailable`. Existing FCR exclusive policy and production-readiness fixtures intentionally select their separate product-specific gate; the generic live-intro flag is not a global kill switch in this contract.
- Preserve configured approved introductory terms in `introPricing` with explicit `purchaseStatus`, `checkoutReady=false`, `providerAvailabilityVerified=false`. Expose `introOffer` only with `requires_provider_validation`. No checkout authority, prices, account/receipt/entitlement processing or provider mode changed.
- Proof: original 1/6 versus candidate 6/6 focused tests; actual existing introductory and FCR-exclusive suites plus new tests 63/63 zero skips with ambient fetch forbidden. Fixture only, not live checkout. Native live catalog observed zero active prices/products in separate read-only review.
- Rollback: leave candidate unapplied or protected reviewed revert; no provider or live-switch state changed. Review dependent clients for compatible display and continue exact-head CI/independent review before release.
- Reconciled together with founder-confirmed pricing wording: same expanded native full test command original 683/690 → combined candidate 690/690; zero skips. Native npm run check passed. No live request, offer price, billing flag or provider mutation.

## 2026-12-29 — account catalog display follows checkout authorization
- Base exact signed PR #130 head `f2ecb1680b1a77a3fabf3f022da332835b553505`. Founder wants actual site accounts and membership with sandbox-only payment testing. The sandbox account browser clients previously hid configured paused first-month pricing and could present actionable consent on malformed or wrong-mode offers.
- Fix both existing sandbox account clients: display configured approved terms separately as unavailable, present explicit consent only for valid test-mode price/terms, fail closed on disabled/stale controls and preserve session, membership, provider and payment activation boundaries. No new public routes, prices, billing flags, secrets or checkout activity.
- Proof: actual browser script logic tested in isolated DOM/HTTP fixture, 4/8 before and 8/8 after, full native Node suite 698/698 candidate, zero skips; npm check passed. Browser fixture is not live account or provider proof. Independent exact-head CI/review, real account persistence and signed payment/entitlement receipts separate.
- Rollback: withhold promotion or revert the independently reviewed change through protected PR; no rollback of payment/Access controls.


## 2027-01-02 — JussPay Makeover OS and permanent no-money guard
- Change: added the JussPay-specific Makeover OS, founder command registration, contract test, and this evidence log. The OS focuses on receipt, entitlement, service fulfillment, and founder alerts; it is explicitly non-transactional.
- Why: service delivery must be observable and failures must notify the founder, without giving agents any ability to move funds or execute real payment APIs.
- Evidence: candidate base `3177d5f3492eb5016d234ef86eeec296a5610f8f`; branch `feat/jusspay-superthink-superspeed-os-20270102`. Existing package test command includes `test/*.test.mjs`, so the new Node contract test is included without package changes. Hosted exact-head CI is not yet observed.
- Rollback: revert this single candidate commit on the same branch; preserve prior candidate history.
- Founder feedback + reason: permanent no-agent-money rule, human decisions reserved for humans, founder-only consequential actions, fail-closed killswitches.
- Approvals needed: exact-head test/CI and independent review; no payment execution is permitted for agents under any approval.
