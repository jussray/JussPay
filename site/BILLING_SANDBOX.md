# Site billing sandbox

This branch connects the public site's account UI to a dedicated, test-mode billing Worker using a private service binding. It does not change the existing production payment routes, merchant accounts, or deployment settings.

## Release prerequisites
- Authorized account representative approves an isolated sandbox deployment.
- Configure the sandbox billing Worker with test-mode Stripe credentials, approved test products, test webhook signing secret, and the dedicated Cloudflare Access verifier binding.
- Create a Cloudflare Access application for the sandbox account page, its JavaScript and account API paths (or protect the entire sandbox hostname). Allow only approved test users. Do not protect Stripe webhook delivery with interactive login.
- Deploy the private verifier from `wrangler.site-auth-sandbox.jsonc` and configure `ACCESS_ISSUER` (the exact HTTPS team domain) and `ACCESS_AUDIENCE` (the application AUD tag). Both site and billing Workers must bind to this verifier. Keep the verifier without a public route.
- Access supplies the authenticated assertion; the verifier checks its signature, issuer, audience and expiry. Never grant founder permissions from an email address.
- Set the billing Worker's application origin to the exact approved HTTPS sandbox site origin.
- Use a dedicated sandbox hostname, not the production site.
- Keep live mode disabled. Enable sandbox checkout only after the test catalog, authentication, webhook and origin configuration are verified.

## Acceptance
1. Sign in with a verified test user; confirm unverified/unauthenticated users cannot access entitlements.
2. Load catalog and initiate an approved sandbox checkout.
3. Complete a Stripe test-mode checkout and observe the signed webhook.
4. Verify entitlement readback from the account page; confirm an unpaid return grants nothing.
5. Exercise duplicate events, wrong customer, refund and failure cases.
6. Verify no production configuration, secrets or data changed.

Cloudflare Access handles the browser session; the application does not store a bearer token in browser storage. Cloudflare Access is the restricted test-user identity solution, not a public customer-registration system. A separate approved customer onboarding and identity migration design is required before production. Access subjects are issuer-qualified; removal and re-enrollment can change a subject, so do not automatically merge accounts by email. This is an incremental account surface, not a marketplace or production release. Existing root and public site configuration stay unchanged.
