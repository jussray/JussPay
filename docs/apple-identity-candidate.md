# PromptOS Apple identity candidate

Status: candidate source and synthetic tests only. The adapter calls a fixed private PromptOS service binding and accepts only the PromptOS read-entitlements identity scope. It never grants access, creates an order, charges a customer, merges accounts or changes existing Google identity keys.

The candidate billing worker exposes an opt-in, exact-URL GET entitlement read through the private JussPay service interface. The adapter is not mounted in general authentication: a product-bound Apple session must not authorize generic checkout, account portals or another product. The scoped read checks the existing account owner, refund suspension, expiry and the approved catalog, filters to PromptOS, never creates an owner and never calls Stripe. The URL constraint does not itself prove a private network boundary; the deployed service binding and ingress policy require independent verification. Keep both activation flags disabled until live identity, storage, revocation and tenant isolation checks pass. Existing payment state stays under JussPay.

Rollback: omit this candidate from the release. No storage or production settings were changed by staging it.

The isolated identity adapter bounds the entire private request and response body to three seconds. A timeout or dropped response returns an identity-unavailable error and does not fall back to another identity or authorize a payment. The deadline is not proof of a live service binding or production activation.

The identity request uses manual redirect handling for Worker service-binding compatibility. Any redirected or non-success response is rejected without following the redirect; the fixed verifier destination, product scope, deadline and response validation remain unchanged. The local Worker rehearsal supplied for the original candidate is synthetic evidence, not deployed service-binding proof.
