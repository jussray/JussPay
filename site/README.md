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

The **HTML content matches** the existing checked-in `site/public/index.html`
asset: 2,979,373 UTF-8 bytes, SHA-256
`a9ee02d4b8caed7673ae3702559880e1a2093691795e6936a6752f8e6779bff7`.
An earlier GitHub connector read returned an empty `content` field for this large
file; the Git blob read and CI hash test confirmed that the file itself is not
empty. The **Worker packaging and serving behavior** still differ: production
embeds the HTML in one script, while the repository uses `ASSETS` and distinct
response-header defaults. A matching source hash alone does not establish
functional parity. Run the release fingerprint guard, review the route/header
differences and stage/smoke-test the assets Worker before replacing production.
An authenticated account-session endpoint is not a founder dashboard or
payment entitlement check.

This directory contains the user-approved emerald-and-gold immersive HTML design. Its founder dashboard and all amounts are **sample preview data**. The public Worker does not access Stripe, initiate purchases, store user sessions, authenticate a customer, or proxy private APIs.

## Deployment contract

- Public frontend Worker: `jusspay-public`, `site/wrangler.jsonc`, `site/public/index.html`.
- Payment backend Worker: `jusspay`, independently deployed from root `wrangler.jsonc`.
- Cloudflare hostname route `jusspay.jussco.company/*` points to `jusspay-public`.
- More-specific routes for `/version*`, `/health*`, `/catalog*`, `/checkout*`, `/portal*`, `/entitlements*`, `/webhook*`, `/subscriptions/*`, `/orders/*`, `/jbh/*`, and `/truthweaver/*` point to `jusspay` and retain Cloudflare Access controls.
- Unknown URLs fail closed with 404, and the public Worker rejects non-GET/HEAD methods.

To deploy the public frontend separately: `npx wrangler deploy --config site/wrangler.jsonc`. **Do not** run a root backend deploy in place of the public frontend or change existing payment/secrets settings. Confirm the Cloudflare route table after deployment. The frontend has no live JussPay auth/checkout integration; a future authenticated product dashboard must use a reviewed identity and tenant isolation contract. No public payment controls should be represented as operational until an end-to-end paid-order receipt is verified.

Run the isolated public Worker tests with `node --test site/test/worker.test.mjs`.

## Preview gate for future asset-based releases

The source SHA-256 check is necessary but not sufficient: the live Worker embeds
the immersive HTML inline, whereas Wrangler packages the repository Worker
with static assets. Before replacing the active production Worker, deploy the
asset-based code to a separate **staging Worker** (do not route customer
traffic there). Then run the read-only parity check with the staging HTTPS origin:

```sh
JUSSPAY_PUBLIC_PREVIEW_URL=https://jusspay-public-qa.YOUR-ACCOUNT.workers.dev JUSSPAY_EXPECTED_PREVIEW_SHA="$(git rev-parse HEAD)" \
  node scripts/verify-public-http-parity.mjs
```

For the responsive drift reconciliation candidate, the parity verifier pins the original asset HTML and the observed production HTTP response separately. The staging response must contain exactly one recovered responsive CSS suffix in the first primary style and exactly one reviewed `full-scene-viewport-fit` style. It removes only these exact byte-for-byte fragments before comparing against the original locked source. The production response is compared in full against its separate fingerprint; arbitrary provider markup is never normalized away. Missing, changed, duplicate, or additional content still blocks release. The new production-response lock requires independent review and provider-version readback before release. This does not waive independent staging visual review or authentication
and payment boundaries.

The script compares unauthenticated root HTML against the separate pinned source and production-response SHA-256 values,
request status and headers, read-only account-session denial, HEAD requests and
404 handling against production. It requires a valid, distinct HTTPS preview,
fails closed on a missing or mismatched staging Worker commit stamp, DNS errors or other mismatches, and sends **no identity tokens or
payments**. The `npm run site:deploy:safe` command enforces both the HTML lock
and this preview gate before attempting any production deployment. Passing
HTTP parity is not a substitute for browser/visual QA and authorized release
approval. Do not assume a staging preview exists until verified.


### Anonymous staging target

`site/wrangler.staging.jsonc` uses a separate `jusspay-public-qa` Worker and the same source entrypoint and asset directory. It has no production routes, AUTH or billing service bindings, or identity-provider configuration; all sign-in flags are off. It is intended only for anonymous baseline visual/HTTP parity and does not establish customer login, founder MFA, or checkout proof.

After exact-head tests and authorized staging deployment, run `npx --no-install wrangler deploy --config site/wrangler.staging.jsonc --var "PUBLIC_RELEASE_SHA:$(git rev-parse HEAD)"` only for this isolated target and verify its actual HTTPS origin before running the existing parity script. Do not add production service bindings to this target. Authentication-enabled preview needs a separate synthetic identity environment and a reviewed exact HTML delta contract; the baseline parity checker intentionally rejects the sign-in link. No parity check is waived. No staging deployment or live proof is implied by this configuration.

Proposed GitHub staging path: create and verify a protected
`jusspay-staging` environment **before** dispatch (main-only, independent
reviewers, prevent self-review). Keep the dedicated staging deployment
credential at that environment only, not at repository or organization
scope. Set the approved staging account ID and exact QA Workers URL as
environment variables. The manual workflow tests and dry-runs first, then
deploys only the anonymous QA target and checks public parity. A QA deploy
receipt does not verify production or live sign-in. Do not set auth or
payment bindings on this target.

Immediately before deployment, the staging workflow checks the live main ref with the short-lived GitHub token in a separate read-only step; neither checkout nor the Cloudflare deployment step retains that token. An inaccessible or changed ref blocks deployment.

## Additive public release witness (review-only)

Repeated anonymous requests can return different edge-decorated HTML bytes for
the same reviewed Worker version. The public Worker can supply the digest of its
actual rendered root response **before** provider decoration, together with a
build-stamped full commit via `PUBLIC_RELEASE_SHA`. The witness is absent
unless that stamp is present, and is not authorization, a payment status, or a
replacement for the existing raw parity gate. This change does not configure
that stamp on any Worker or enable authentication or billing.

An approved release reviewer can run the separate read-only witness check with
`CF_ACCOUNT_ID`, `CF_ZONE_ID`, and `CF_READ_TOKEN` supplied by the existing
protected review environment (use scoped Zone/Worker read access only):

```sh
node scripts/verify-public-release-witness.mjs /path/to/reviewed-witness.json
```

The reviewed receipt must have schema `jusspay/public-worker-witness@v1`,
hostname field `host`, public Worker field `service`, provider `versionId`,
full Git `commit`, and `bodySha256` for the reviewed pre-edge rendered body.
Derive that digest from the independently reviewed, exact-release candidate,
not from an arbitrary production response or an edge annotation. Before and
after anonymous GET/HEAD/session/404 checks, the verifier requires the
production wildcard route and one matching stamped version at 100% traffic.
An older Worker without the stamp, a moved version, production auth behavior
drift, or unreadable provider evidence fails closed. Keep staging body parity,
visual QA, source lock, and existing raw HTTP parity separately enforced until a
subsequent explicitly reviewed release-lane change. Do not commit credentials or
instruct anyone to paste them into a PR.

### Calculator-only release candidate

`node scripts/package-payout-assets.mjs` prepares only the calculator assets.
`site/wrangler.payout-only.jsonc` describes a separate Worker with no domain,
public preview, backend binding, or production route. It does not replace the
existing site Worker or billing API. The existing protected full-site QA lane
must attest the exact candidate before route approval. Any production cutover
must independently verify the serving Worker, add only the two approved
calculator paths, confirm home, account and checkout parity, and record
separate rollback instructions. No credential or charge is part of this build.
