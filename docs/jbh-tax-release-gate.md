# JBH live Checkout tax release gate (read-only)

The JussPay/JBH release verifier now requires the live Checkout Worker binding
`JBH_AUTOMATIC_TAX_ENABLED` to be the literal plain-text value `true`.
Missing, duplicated, false or non-boolean values fail the configuration check.

This does **not** turn on payments, install a binding, create a tax registration,
or verify that taxes are calculated or remitted. It prevents a read-only
release report from incorrectly calling this particular tax requirement met
when the automatic-tax opt-in has not been configured.

The checkout implementation uses `automatic_tax[enabled]=true` only if
`JBH_AUTOMATIC_TAX_ENABLED=true`, and enforces its inclusive-tax policy and
product/shipping tax codes. Verify the actual approved catalog and shipping
tax codes (server secrets, never GitHub files) before enabling this flag.
For Stripe Prices, verify tax-inclusive behavior and the linked product tax code.

Before separately authorizing a live cutover:

1. Confirm the merchant's Stripe Tax settings and registrations for applicable
   jurisdictions; an active Stripe Tax setting without registration for a
   jurisdiction does not guarantee collection there.
2. Verify that every approved SKU and the shipping line have the correct tax
   treatment and code. Do not infer codes from item names.
3. Exercise an isolated Stripe **sandbox** Checkout Session for representative
   registered/unregistered addresses, inspect provider tax results, and check
   that the JussPay order reconciliation matches the session totals.
4. Independently verify payment webhooks, the private live receipt journal and
   supplier dispatch authority. No supplier acceptance follows from this gate.

The release verifier still sets `taxPolicyVerified:false` because binding
presence cannot establish product tax classification, jurisdictional coverage,
or provider calculations. Keep the retired `JBH_LIVE_CHARGES_APPROVED` flag false in versioned configuration.
Live authorization comes only from the separately managed runtime authority
and emergency state described in [Payment Safety Gate](../PAYMENT_SAFETY_GATE.md).
