# JBH emergency checkout recovery (code-only)
Do not perform live operations as part of CI, deployment, or a routine build.
An explicit halt is required before recovery. Independently deny the database authority
and verify the active JussPay/private release identities; keep checkout disabled.
The owner-only emergency session endpoint supports GET inspection and a separate
explicit per-order POST confirmation. It reads Stripe using the JBH account only,
checks exact order/session linkage and unpaid/open state, and refuses completed or
mismatched sessions. No bulk cancellation, refunds, or supplier actions exist.
An expired provider session still requires the signed webhook for order state.
If the provider session ID is missing, or the provider call outcome is unknown,
retain the order and reconcile the exact provider record manually. A successful
expiration of one session is not proof that all outstanding sessions are closed.
The dual historical rollback gap remains: do not restore either pre-gate version.
Use independently controlled deployment permissions and a reviewed forward release.
Before reopening, confirm the authority database, live provider, old session inventory,
webhook continuity, and exact release identities. No approval is granted by this file.

The v3 protocol requires a fresh nonce and exact core release identity on every signed authority probe. The receiver checks the approved core/receiver pair independently. Historical v1/v2 and mixed versions fail closed. Every new release requires independent review of the new pair. Simultaneous rollback to two pre-gate versions still requires independent deployment restrictions.

The readiness response carries `x-jbh-response-signature`, a lowercase hex HMAC-SHA256 over `jbh-readiness-response@v3` followed by a newline and the exact JSON response bytes, using the separate live receipt secret. The core verifies the MAC before parsing and checks the fresh nonce, exact core SHA, and receiver SHA format. Older unsigned readiness responses cannot authorize checkout. Paid receipt v1 remains unchanged.
