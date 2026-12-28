# Engineering evidence log

## 2026-12-28 — sandbox one-time checkout customer binding
- Base: c9bca6440464d1633ba2283eea495bab931d9145. The existing one-time route omitted the authenticated subject and configured provider customer when creating the checkout session; new bound orders require matching provider readback before paid-state persistence.
- Smallest fix: use the existing BillingAccount customer reference and authenticated subject; verify configured sandbox account and customer ownership; keep the server-owned amount and existing idempotency key; reject mismatched customer/session/subject. Preserve legacy unbound historical receipts. All live gates and offer activation remain unchanged.
- Regression: nine isolated fixture tests fail on original source and pass on candidate. Existing affected suites 38/38; local repository snapshot suite 673/673, zero skips, isolated network namespace, no actual provider requests. Hosted CI, exact deployed version, merchant scope authorization and real settlement through JussPay remain unverified.
- Founder direction: all payments through JussPay; scope in writing first; no live switch or spend without explicit approval. Test fixtures are not production receipts.
- Rollback: revert the eventual reviewed commit using `git revert <merged-fix-commit>`; do not force-push or change payment switches.
