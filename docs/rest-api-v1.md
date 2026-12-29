# JussPay REST API v1

This additive contract uses the existing Cloudflare billing Worker and its private AUTH and Durable Object bindings. It is intended for authorized app servers, not direct browser requests. It does not change activation settings, merchant verification, account ownership, pricing or payment mode.

The table describes authentication **inside the billing Worker**. `None` means no JussPay visitor Bearer token at this layer; it does not mean anonymous production access. Cloudflare Access can reject a request before it reaches the Worker. Use only approved server-to-server access; never place an Access credential in frontend code. A Cloudflare Access HTML response (including HTTP 403) is not REST JSON, a Worker health result, or a billing failure.

| Method | Path | Worker authentication |
| --- | --- | --- |
| GET | /v1/version | None |
| GET | /v1/health | None |
| GET | /v1/catalog | None |
| GET | /v1/offer?product=<product> | Visitor Bearer token |
| POST | /v1/checkout | Visitor Bearer token |
| POST | /v1/portal | Visitor Bearer token |
| GET | /v1/entitlements | Visitor Bearer token |
| POST | /v1/subscriptions/orders | Visitor Bearer token |
| POST | /v1/subscriptions/checkout | Visitor Bearer token |
| GET | /v1/subscriptions/status | Visitor Bearer token |
| GET | /v1/subscriptions/entitlement | Visitor Bearer token |
| POST | /v1/orders/checkout | Visitor Bearer token |
| POST | /v1/woocommerce/offer | Woo bridge bearer key |
| POST | /v1/woocommerce/checkout | Woo bridge bearer key |
| POST | /v1/woocommerce/membership | Woo bridge bearer key |

Request bodies, query parameters, response bodies and existing success/error semantics are those of the corresponding unversioned endpoint in [the runtime contract](../README.md). For example, the release identity read returns `{ "ok": true, "sha": "<40-character commit SHA>", "service": "JussPay" }` only when a release SHA is configured. The versioned contract additionally rejects unsupported methods with 405 and an Allow header and rejects unknown v1 paths with 404. Existing product-specific /v1/promptos and /v1/chief routes retain their separate server-to-server authentication and methods.

The provider callbacks remain on their existing signed webhook URLs. JBH, TruthWeaver, monetization, private sandbox and specialized entitlement bridges are not exposed as generic v1 aliases. Existing test-only restrictions and merchant isolation remain in force.

Do not expose private service tokens to browsers, enable charges from this document, use caller-supplied prices, or infer access from checkout redirects. No new public hostname, route, CORS policy, Stripe configuration, or activation change is included. Deployment and real provider verification are independent requirements.

## Catalog pricing and availability

The catalog keeps configured introductory pricing visible in `introPricing`, with `configuredPricingApproved`, `purchaseStatus`, `checkoutReady=false` and `providerAvailabilityVerified=false`. An unavailable entry does not include `introOffer`. The legacy `introOffer` field is returned only when the existing product and checkout gates classify the entry as `requires_provider_validation`; it is not a guarantee that provider validation or checkout will succeed. Clients must use `purchaseStatus` and the authenticated offer/checkout routes, never treat configured terms as charge authority. FCR's existing product-specific exclusive eligibility remains separate from generic introductory configuration. Existing paid receipt and reconciliation behavior is unchanged.

## Verification

Run `npm run check` and `npm test` against the exact candidate commit. The v1 regression tests cover route/response parity, disabled-payment behavior, protected-route behavior, method validation, excluded routes, and product-specific bridge compatibility. The existing full suite remains required. A green source test run alone does not prove deployed availability, payment processing, or fulfillment.

Local service-binding regression coverage also exercises verified identity, body/query forwarding, server-priced order persistence, deduplication, and cross-account denial. These fixtures never call Stripe.

## Release verification

Use the existing protected backend release lane. The read-only production readiness workflow reports whether the canonical Cloudflare `jusspay.jussco.company/v1/*` route targets the core `jusspay` Worker. A passing route check does not prove the serving commit. Independently request `GET /v1/version` from an authorized server lane and check response content type before parsing JSON and verify a JSON response with the exact released SHA, then verify public catalog output and authorized customer isolation against that same serving version. Keep billing activation and the provider checkout receipt separate. This change does not provision or repoint a Cloudflare route.


## WooCommerce bridge

The optional WooCommerce adapter lives in `integrations/woocommerce/jusspay-gateway.php`. It is disabled until both WordPress and JussPay are explicitly configured. WordPress never receives a Stripe secret. The gateway sends only an allowlisted JussPay product slug, a pseudonymous customer reference, an order ID, and the exact renewal-consent receipt derived from the server-owned offer response.

JussPay requires `WOOCOMMERCE_BRIDGE_ENABLED=true`, distinct 43-128 character `WOOCOMMERCE_BRIDGE_KEY` and server-only `WOOCOMMERCE_RECEIPT_KEY`, an exact HTTPS `WOOCOMMERCE_ORIGIN`, a short `WOOCOMMERCE_STORE_ID`, and a JSON `WOOCOMMERCE_PRODUCTS` allowlist. None of those settings enables Stripe charges by itself; the existing payment, refund-policy, approved-plan, merchant, tax, and provider checks still apply.

The checkout bridge uses the fixed `/checkout/jusspay/<order-id>` return contract and never accepts a price, Stripe account, Stripe Price ID, arbitrary return URL, merchant ID, or customer email. Its renewal-consent object must contain exactly the approved fields and exactly match the server-owned first invoice, renewal amount, interval and terms URL. WordPress derives the customer reference with HMAC and stores only that pseudonym plus the JussPay product slug on the Woo order. A Woo order reaches paid status only after JussPay verifies the exact Stripe Checkout Session created for that Woo order, confirms that session is paid, validates its exact subscription and first invoice, and returns the approved entitlement. A generic pre-existing entitlement or browser redirect is never payment proof. The opaque Woo checkout receipt is HMAC-bound with the separate server-only receipt key to store, customer pseudonym, product, Woo order ID, and Stripe Checkout Session ID, so it cannot be replayed across orders or sessions and bridge-auth key rotation does not invalidate pending receipts.

For WordPress, define both `JUSSPAY_WOOCOMMERCE_BRIDGE_KEY` and a separate `JUSSPAY_WOOCOMMERCE_PSEUDONYM_KEY` in `wp-config.php`. The gateway intentionally has no database-backed service-key field. The bridge key authenticates server-to-server requests; the pseudonym key exists only to derive stable customer references so bridge-key rotation does not change customer identity. Map each eligible Woo product with the `_jusspay_product` product meta field. The gateway intentionally requires a signed-in customer, exactly one mapped line item, quantity one, explicit introductory-renewal consent, and a Woo order whose currency/total exactly match the server-owned USD $1 first invoice. Woo tax, shipping, and discounts must be zero on this lane because Stripe/JussPay owns automatic-tax calculation and payment amount.

No WordPress site, provider secret, production Worker variable, route, or payment switch is created by this source change. Install and test the plugin on an authorized staging WordPress site first, then verify the exact JussPay release SHA and a Stripe test-mode checkout/webhook/entitlement round trip before any production enablement.


### Dedicated WooCommerce staging

The external WordPress adapter has its own isolated Cloudflare target, `jusspay-woocommerce-sandbox`, defined by `wrangler.woocommerce-sandbox.jsonc`. It is separate from both the anonymous `jusspay-public-qa` site and the service-bound `jusspay-site-billing-sandbox` Worker. The committed defaults are deliberately non-operational: `STRIPE_LIVE=false`, `PAYMENTS_ENABLED=false`, `INTRODUCTORY_OFFERS_ENABLED=false`, `WOOCOMMERCE_BRIDGE_ENABLED=false`, and `APPROVED_PLANS={}`.

The manual `Deploy JussPay WooCommerce staging` workflow runs only from exact `main` and uses the protected `jusspay-woocommerce-staging` environment. That environment must provide `JUSSPAY_WOOCOMMERCE_STAGING_ACCOUNT_ID`, `JUSSPAY_WOOCOMMERCE_STAGING_DEPLOY_TOKEN`, and `JUSSPAY_WOOCOMMERCE_STAGING_URL`. The deployment token must be staging-scoped; do not reuse a production payment credential. The workflow dry-runs the exact config, rechecks live main immediately before deploy, then probes the deployed Worker and requires health 503/unconfigured, Woo bridge 503/unavailable, and unknown-route 404. Those negative checks prove the staging target stayed fail-closed; they do not prove a test payment.

To progress beyond fail-closed staging, first connect an authorized WordPress staging site, set its exact HTTPS origin and product allowlist on the sandbox Worker, install a dedicated bridge key on both sides, configure test-only Stripe mappings and approved test plans, then separately turn on the sandbox bridge/intro/payment switches. After that, require a real Stripe test-mode checkout → signed webhook → JussPay entitlement → Woo order reconciliation receipt before considering a live rollout. Production remains unchanged until a separately reviewed and authorized promotion.
