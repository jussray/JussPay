# JussPay Payment Operations Makeover OS

## Mission
Make JussPay's developer, merchant, and operations surfaces clearer about payment state, reconciliation, evidence, and fail-closed safety.

## Tiers
0. **Ops Reality:** Map existing payment status surfaces, catalog source, webhook contracts, receipts, and current test gates.
1. **Operator Journey:** Trace merchant setup, checkout readiness, webhook receipt, entitlement, refund request, and reconciliation.
2. **Safety UX:** Make disabled, blocked, pending, failed, and verified states unmistakable and explain the evidence behind each.
3. **Build:** Improve one read-only or isolated surface without touching live financial state.
4. **Proof:** Test stale events, duplicate webhooks, missing signatures, price spoofing, and failure states.
5. **Review:** Verify fail-closed behavior, audit trail, privacy, rollback, and explicit human decision gates.

## Commands
- `/makeover`
- `/makeover operations`
- `/makeover merchant-status`
- `/makeover receipts`
- `/makeover reconciliation`
- `/makeover proof`

## Framework
Payment-state modeling; evidence-first ops; idempotency; fail-closed UX; auditability; adversarial flow tests.

## Invocation prompt
Inspect the current product source, not a generic reference. Preserve existing routes, assets, components, design tokens, data contracts, and product boundaries. Identify the single highest-value improvement supported by evidence. Build only the approved bounded slice, add a focused regression check, and use Playwright for affected user-facing journeys. Report exact repo, branch, SHA, files, tests, evidence, risks, rollback, and founder gate.

## Authority and killswitches
Never activate charges, move money, refund, alter provider state, expose merchant/customer data, or make a financial status appear successful without durable evidence. Preserve charges-off config.

- Makeover is a product-quality workflow, not an authority grant.
- Global, repository, project, provider, privacy/security, and operation-specific kill switches fail closed.
- No prompt, agent, tier, or model can override or reset a kill switch.
- No merge, deployment, public release, live provider change, or destructive action without exact founder approval.
- No agent may move anyone's money.
- Human-impacting decisions remain with the relevant human authority.

## Definition of done
The selected screen or flow is improved, the existing product identity and working behavior are preserved, focused checks pass, Playwright covers the changed journey, and rollback plus the next founder gate are explicit.
