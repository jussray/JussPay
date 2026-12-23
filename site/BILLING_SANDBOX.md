# Site billing sandbox

This branch connects the public site's account UI to a dedicated, test-mode billing Worker using a private service binding. It does not change the existing production payment routes, merchant accounts, or deployment settings.

## Release prerequisites
- Authorized account representative approves an isolated sandbox deployment.
- Configure the sandbox billing Worker with test-mode Stripe credentials, approved test products, test webhook signing secret, and the dedicated sandbox authentication binding.
- Configure the sandbox site with the matching Supabase URL and publishable key. Do not use service-role or secret keys.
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

The browser intentionally keeps its access token in memory only; signing in again after a provider redirect is required. This is an incremental account surface, not a marketplace or production release. Existing root and public site configuration stay unchanged.

## Optional registration (sandbox only)

The registration form is hidden unless the sandbox site's environment explicitly opts in with `SITE_REGISTRATION_ENABLED=true`. This is a UI rollout flag, not a Supabase authorization control. Before any authorized sandbox rollout, verify provider email confirmation, redirect allowlist, signup restrictions/rate limits and the separate sandbox identity project. Never use production identity or payment settings for this test. Registration does not establish a browser session; a provider response containing a session or access token disables the form for that page load. Existing server-side identity checks remain authoritative. No deployment configuration is enabled by this change.

## Cloudflare Access sandbox alternative

The dedicated Access sandbox configuration selects `SITE_AUTH_MODE=cloudflare-access` and binds both site and billing to the private verifier. The existing optional Supabase registration implementation remains available only in its separate Supabase-mode sandbox configuration; never combine identity bindings or migrate subjects by email. Access mode does not expose the registration form or Supabase publishable configuration and does not accept browser Authorization as a substitute for an Access assertion. The site verifies the signed assertion before forwarding even catalog requests. The original test-only and production authorization gates remain in force. Provider setup and deployment require separate approval.

The default Supabase manifests use `site/wrangler.sandbox.jsonc`, `wrangler.site-billing-sandbox.jsonc` and the separate, unprovisioned verifier `wrangler.site-auth-supabase-sandbox.jsonc`. The Access alternatives are `site/wrangler.access-sandbox.jsonc` and `wrangler.site-billing-access-sandbox.jsonc`. They deliberately target the same isolated sandbox service names: these are mutually exclusive configuration profiles, not two independently deployable environments. Do not switch an existing sandbox identity provider or deploy either alternative without separate approval, an identity/data migration review, and provider-side Access verification. No public route or payment flag is enabled by these manifests.

## Supabase sandbox isolation

The billing sandbox must bind AUTH only to the dedicated `jusspay-site-auth-supabase-sandbox` service, never the production JussPay verifier. Its new private manifest defaults identity approval off. After separate provider review, configure `SANDBOX_SUPABASE_URL`, its publishable key `SANDBOX_SUPABASE_PUBLISHABLE_KEY`, and a complete reviewed list of production Supabase origins (`SANDBOX_PRODUCTION_SUPABASE_ORIGINS`, JSON array) in provider settings. The sandbox must not equal any production issuer. This adapter denies other issuers and never dispatches Google, production, or Cloudflare Access identities. Independently verify the actual sandbox identity project, user enrollment, and service binding before enabling the identity approval flag. Do not enable payments or change production, Access profile, or Durable Object migration based on fixture tests. No identity provider, credentials or deployment has been provisioned by this source-only candidate.
