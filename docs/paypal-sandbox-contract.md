# Direct PayPal sandbox boundary

This is an unmounted, source-level PayPal Orders v2 adapter for explicitly approved
one-time web offers; it is not an activated checkout, customer route, recurring
billing integration, or license delivery. Existing Stripe checkout remains unchanged.
No production endpoint is implemented in this adapter.

The adapter uses server-only OAuth client credentials and authenticated Orders v2
create, read and capture requests to PayPal's sandbox. Local tests substitute every
network response; no actual provider transaction or account relationship is proven.
Payment proof is separate from application entitlement. An approved offer's entitlement
identifier is bound to the payment receipt, but the adapter grants none.

## Integration gate (not deployed)

Before connecting this adapter to customer routes:

1. Verify the correct Juss & Co PayPal sandbox merchant, credentials, supported web
   offer, final disclosed amount, tax/refund treatment, and approved callback paths.
   Keep merchant and provider modes separate from JBH retail, Stripe and native
   mobile-store purchase rules. Store credentials only as server-managed secrets.
   No offer is approved merely by adding a product name or fixture.
2. Extend the authenticated BillingAccount's durable order state with one
   provider-exclusive attempt per purchase. Refuse PayPal-reserved orders in
   every existing Stripe creation path and vice versa. Persist the exact immutable
   reservation before the first provider request; persist the validated PayPal
   order ID before exposing the approval URL. Do not start a new external order
   when a create outcome is uncertain. Recover or hold it within the provider's
   idempotency window. The adapter itself cannot supply this persistence.
3. Add authenticated, CSRF-protected start and capture POSTs. An anonymous return
   GET or browser callback token alone must never capture payment. Lock the durable
   capture attempt before invoking the adapter, verify the current authenticated
   subject and immutable order binding, and reconcile any ambiguous outcome.
   Preserve the original capture-reservation timestamp; do not refresh it to
   retry a stale attempt. Create and capture POSTs are bounded conservatively
   below the documented default idempotency retention period. A stale capture
   can reconcile a completed exact provider read but cannot emit another POST.
   Keep credentials, raw provider responses, customer details and tokens out of logs.
4. Before any entitlement grant, reconcile the exact provider order and capture IDs,
   amount, currency, merchant and subject-bound receipt against durable state.
   Implement independently verified webhook delivery and readback for refunds,
   reversals and disputes, including replay-safe storage and timely revocation.
   Preserve one-time access semantics and do not turn a sandbox receipt into a
   live payment, product activation or license.
5. Verify the approved provider account using isolated authorized sandbox customers
   and negative cross-account/replay tests. A separate reviewed production adapter,
   production merchant configuration, approved offer catalog, independent review,
   exact-head CI and deployment/runtime verification are required before activation.

Official API contracts:
- [Authentication](https://developer.paypal.com/api/rest/authentication/)
- [Orders v2](https://developer.paypal.com/api/orders/v2)
- [Idempotency](https://developer.paypal.com/api/rest/reference/idempotency/)
