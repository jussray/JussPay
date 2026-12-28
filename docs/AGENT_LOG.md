# Engineering evidence log

## 2026-12-28 — sandbox one-time checkout customer binding
- Base: c9bca6440464d1633ba2283eea495bab931d9145. The existing one-time route omitted the authenticated subject and configured provider customer when creating the checkout session; new bound orders require matching provider readback before paid-state persistence.
- Smallest fix: use the existing BillingAccount customer reference and authenticated subject; verify configured sandbox account and customer ownership; keep the server-owned amount and existing idempotency key; reject mismatched customer/session/subject. Preserve legacy unbound historical receipts. All live gates and offer activation remain unchanged.
- Regression: nine isolated fixture tests fail on original source and pass on candidate. Existing affected suites 38/38; local repository snapshot suite 673/673, zero skips, isolated network namespace, no actual provider requests. Hosted CI, exact deployed version, merchant scope authorization and real settlement through JussPay remain unverified.
- Founder direction: all payments through JussPay; scope in writing first; no live switch or spend without explicit approval. Test fixtures are not production receipts.
- Rollback: revert the eventual reviewed commit using `git revert <merged-fix-commit>`; do not force-push or change payment switches.

## 2026-12-28 — public account reconnect regression (source-only)
- Current native main: db2ba7c35657f8bee8e2a8f808ea7e44f935403b. The account UI initially did not retry config on reconnect and could display stale verified identity after disconnect, including an in-flight response.
- Fix: bounded config-only reconnect generation and clear disconnected local state, retaining user-initiated reauthentication and existing server/session/billing/registration boundaries. Do not claim remote revocation.
- Exact local proof: 6/9 baseline with three new regression cases failing; 9/9 candidate pass and combined suite 676/676, zero skips, OS network-isolated. No browser/device, provider, authenticated signup, hosted CI or live deployment claim.
- Rollback: revert the eventual separately reviewed commit on the protected lane, without changes to billing, provider settings, account records or live switch.
- Founder direction: public signup and account functionality first, but each provider/account, tenant and payment gate remains separately verified.
