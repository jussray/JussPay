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
