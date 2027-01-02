# Local JussPay ops

## Respect the architecture law

- Treat JussPay as the central Payment OS. Build Core first, then Commerce, then Billing, then Operations, then Intelligence, then Command.

- Keep Chief AI, SolContinuity, PromptOS and FCR as independent services. None of them may block a payment path.

- Price from the server-side catalog only. A price a client sends is never a price.

## Check the armed state before believing it

- Read the live health surface and the live checkout surface instead of trusting a past arming report. Arming claims rot when deploys land.

- Walk the whole chain for a storefront sale. The catalog gate and the checkout gate are the same gate, so an empty live catalog means no live checkout exists.

- Name each failing sub-check separately. A chain with three stacked blockers gets three named fixes in dependency order, never one blended verdict.

## Apply the settings law

- Expect the repository config to pin live charges off by design. The pin and its test are deliberate and stay untouched.

- Arm through the provider settings surface, never by editing the pinned config.

- Re-apply the settings flip after every deploy of the payment Worker or the storefront, then read the settings back and record the readback.

- Run the repository release check script after any arming change and keep its output with the report.

## Protect the money path

- Fail closed. When a precondition is unproven, the correct state is charges off and a named blocker, never a hopeful enable.

- Keep the live merchant identity exact per storefront. Juss Ray Beauty Co is the live merchant for Juss Beautiful Hair, and no other merchant name substitutes.

- Track time-boxed approvals as deadlines. A vendor authority stamp that lapses turns a live store dark, so re-stamp before the lapse date, not after.

- Verify webhook registration on the provider side before calling a payment flow operational. Code that handles a webhook is not proof the provider sends it.

## Available connectors

- [Stripe](/opt/hatch/connectors/stripe/CONNECTOR.md) for the provider side of products, payments, subscriptions and webhooks. Its connection currently needs reauthorization before any read succeeds.

- [Shopify](/opt/hatch/connectors/shopify/CONNECTOR.md) for storefront catalog and order state on Shopify-backed stores.

- [GitHub](/opt/hatch/connectors/github/CONNECTOR.md) for the JussPay repository state and its release check history.

- Use `muse.connector_search` to find other connectors and `muse.skill_search` to find related skills.

- If nothing here fits, look on the web for a maintained API or MCP server and set it up with [Custom Connectors and MCPs](/opt/muse/skills/custom-connector-setup/SKILL.md), or build a custom connector.

## Executable enforcement

- Armed-state sentinel: `python3 ~/workspace/jbh-armed-sentinel/witness.py` (read-only; also runs daily as cron `jbh-armed-state-sentinel`, reports changes only). It reads the live storefront version + probes, the jusspay and receiver Worker bindings by name/presence, and the vendor-stamp freshness window.
- Release check: JussPay repo `scripts/check-jbh-release.mjs` — its check logic is covered by `test/jbh-release-check.test.mjs` (`node --test test/jbh-release-check.test.mjs`). Its live mode additionally requires operator env (CF_ACCOUNT_ID, CF_READ_TOKEN, EXPECTED_RELEASE_SHA, CF_STOREFRONT_WORKER) and is not runnable from an agent seat without those; never substitute a guessed token.
- Last run (2026-12-02): witness executed — conforming: False, 11 failing checks (the three known stacked blockers: storefront flag false, missing founder-approval/emergency bindings, unconfigured private-receipt lane; live catalog still jusspay_unavailable with 0 products); it also caught the storefront deployed SHA moving to 0c58c5c9df4d (the PR #164 merge deploy). Vendor stamp presumed 2026-11-28, 3.27 days remaining at run time. Release-check tests 16/16 on JussPay main @ 51e7cb9 (which matches the deployed worker's RELEASE_SHA). Logs: ~/workspace/ecosystem-build-20261202/skills-runtime/jusspay-witness-run.txt and jusspay-release-check-test.txt.


## Superthink and Superspeed modes

- `/superthink` runs Source Truth → Flow Architecture → Money-Path Redteam → Gate Decision. Focus commands: `/superthink payment-flow`, `/superthink merchant`, `/superthink webhook`, `/superthink reconciliation`, `/superthink release-gate`.
- `/superspeed` runs Quickscan → Isolated Sprint → Parallel Proof → Release Evidence. Focus commands: `/superspeed quickscan`, `/superspeed source-fix`, `/superspeed parallel-tests`, `/superspeed proof`.
- Both modes are non-authorizing. Preserve the pinned charges-off configuration and all fail-closed checks. Never activate charges, issue refunds, transfer funds, alter merchant/provider settings, handle secrets, deploy, or migrate live state.


- `/makeover` modernizes read-only payment operations surfaces: Ops Reality → Operator Journey → Safety UX → Build → Proof → Review. Focus with `/makeover operations`, `/makeover merchant-status`, `/makeover receipts`, or `/makeover reconciliation`. Preserve disabled/blocked/pending/failed/verified distinctions; never arm or mutate the live money path.
