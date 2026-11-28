# JussPay public site — isolated from payment backend

## Production source-of-truth warning (2026-11-28)

The **actual Cloudflare production** `jusspay-public` Worker is a self-contained
`worker.js` embedding the full immersive HTML. It is **not** the same deployment
form as this repository's `site/worker.mjs` + `site/public` assets build.
**Do not run `npx wrangler deploy --config site/wrangler.jsonc` in production**
until the rendered HTML and all asset behaviors are independently compared and
validated. That command can replace the live immersive page even though the
repository's code and tests are valid.

A targeted Cloudflare Worker Version upload preserved the original inline HTML
source exactly and added only an authenticated, read-only `GET /account/session`
route with private `AUTH` service binding to `jusspay-auth`. The version was
subsequently deployed at 100%:

- Current version: `944c8eb4-d0ad-4632-810e-e7a85c096e02`
- Prior version (rollback candidate): `814ee7eb-c0e2-4b42-9079-117028a462e6`
- Neither code nor its deployment authorizes purchases or live Stripe charging.
- This is **not** confirmation of live customer login or payment readiness.
- Cloudflare retains historical versions according to its retention policies; do not
  assume this rollback version will remain available indefinitely.

Cloudflare-side source and the repository **remain different**; reconcile the
actual immersive HTML into a reviewed, reproducible repo build before the next
public Worker deployment. An authenticated account-session endpoint is not a
founder dashboard or payment entitlement check.

This directory contains the user-approved emerald-and-gold immersive HTML design. Its founder dashboard and all amounts are **sample preview data**. The public Worker does not access Stripe, initiate purchases, store user sessions, authenticate a customer, or proxy private APIs.

## Deployment contract

- Public frontend Worker: `jusspay-public`, `site/wrangler.jsonc`, `site/public/index.html`.
- Payment backend Worker: `jusspay`, independently deployed from root `wrangler.jsonc`.
- Cloudflare hostname route `jusspay.jussco.company/*` points to `jusspay-public`.
- More-specific routes for `/version*`, `/health*`, `/catalog*`, `/checkout*`, `/portal*`, `/entitlements*`, `/webhook*`, `/subscriptions/*`, `/orders/*`, `/jbh/*`, and `/truthweaver/*` point to `jusspay` and retain Cloudflare Access controls.
- Unknown URLs fail closed with 404, and the public Worker rejects non-GET/HEAD methods.

To deploy the public frontend separately: `npx wrangler deploy --config site/wrangler.jsonc`. **Do not** run a root backend deploy in place of the public frontend or change existing payment/secrets settings. Confirm the Cloudflare route table after deployment. The frontend has no live JussPay auth/checkout integration; a future authenticated product dashboard must use a reviewed identity and tenant isolation contract. No public payment controls should be represented as operational until an end-to-end paid-order receipt is verified.

Run the isolated public Worker tests with `node --test site/test/worker.test.mjs`.
