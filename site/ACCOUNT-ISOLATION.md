# Account isolation — deployment gates

The public landing page remains separate from payment APIs. GET /account/session is a read-only role probe. It returns no personal identifiers, balances, orders, or payment data. It uses a private AUTH service binding and never trusts request-supplied identity or role headers, query parameters, or cookies.

Before enabling account screens:
- Verify the existing private AUTH deployment and bind it to the site Worker. Do not expose the AUTH Worker publicly.
- Provision the founder through a verified identity provider account and independent operator approval. Set FOUNDER_SUBJECT privately to that exact provider-qualified immutable subject; never grant founder access from email/domain alone. Require MFA (aal2). Do not disclose the subject publicly.
- Keep founder financial routes inaccessible until they independently enforce the same verified subject and MFA checks on every request. A session role response is not a bearer credential or authorization grant for other routes.
- Scope customer and seller data server-side to the verified subject and approved tenant membership. Never use browser-provided account identifiers as authorization.
- Before deployment, test anonymous, unconfirmed, expired, wrong issuer, spoofed role, ordinary customer, second customer, founder without MFA, founder with MFA, and provider outage paths. Use synthetic accounts/data; no real financial data or transactions.
- Registration, session UI, account recovery, seller onboarding and financial dashboard integrations are outside this change. Do not weaken existing Cloudflare Access, payment gates, or existing account isolation.

Run the repository checks and node --test site/test/*.test.mjs in a clean checkout. The probe must remain fail-closed if AUTH is missing.
