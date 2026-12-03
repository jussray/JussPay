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

## 2026-12-03: isolated Apple service-binding candidate

- Exact predecessor `f85ca724124205c5c58e5ec0f594b83daa0734d5`: both hosted push workflows passed (47198848665 and 47198848439). The existing PromptOS sandbox config has no Apple verifier binding.
- Separate `wrangler.promptos-apple.candidate.jsonc` declares a distinct non-public Worker name and fixed `PROMPTOS_APPLE_AUTH` service target `promptos-apple-verifier-sandbox`, matching the local PromptOS verifier patch. Both Apple feature flags and every inherited payment flag remain false; the catalog is empty. Existing deployed configs are untouched. This candidate is not a deployment instruction.
- Local Node 22 regression tests: 2 failed on missing candidate, then 2 passed after adding it; baseline config blob matched GitHub. New CI checks enforce exact binding, private ingress, inactive flags, and sandbox-owned storage. Real service-binding resolution, actual Workerd persistence, Apple callback issuance and revocation remain unverified. The peer source is still awaiting a signed commit. No deploy, merge, activation or charges. Rollback: omit or revert these candidate-only additions; leave existing sandbox and production unchanged.
