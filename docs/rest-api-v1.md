# JussPay REST API v1

This additive contract uses the existing Cloudflare billing Worker and its private AUTH and Durable Object bindings. It is intended for authorized app servers, not direct browser requests. It does not change activation settings, merchant verification, account ownership, pricing or payment mode.

| Method | Path | Authentication |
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

Request bodies, query parameters, response bodies and existing success/error semantics are those of the corresponding unversioned endpoint in [the runtime contract](../README.md). For example, the release identity read returns `{ "ok": true, "sha": "<40-character commit SHA>", "service": "JussPay" }` only when a release SHA is configured. The versioned contract additionally rejects unsupported methods with 405 and an Allow header and rejects unknown v1 paths with 404. Existing product-specific /v1/promptos and /v1/chief routes retain their separate server-to-server authentication and methods.

The provider callbacks remain on their existing signed webhook URLs. JBH, TruthWeaver, monetization, private sandbox and specialized entitlement bridges are not exposed as generic v1 aliases. Existing test-only restrictions and merchant isolation remain in force.

Do not expose private service tokens to browsers, enable charges from this document, use caller-supplied prices, or infer access from checkout redirects. No new public hostname, route, CORS policy, Stripe configuration, or activation change is included. Deployment and real provider verification are independent requirements.

## Verification

Run `npm run check` and `npm test` against the exact candidate commit. The v1 regression tests cover route/response parity, disabled-payment behavior, protected-route behavior, method validation, excluded routes, and product-specific bridge compatibility. The existing full suite remains required. A green source test run alone does not prove deployed availability, payment processing, or fulfillment.

Local service-binding regression coverage also exercises verified identity, body/query forwarding, server-priced order persistence, deduplication, and cross-account denial. These fixtures never call Stripe.

## Release verification

Use the existing protected backend release lane. The read-only production readiness workflow reports whether the canonical Cloudflare `jusspay.jussco.company/v1/*` route targets the core `jusspay` Worker. A passing route check does not prove the serving commit. Independently request `GET /v1/version` and verify a JSON response with the exact released SHA, then verify public catalog output and authorized customer isolation against that same serving version. Keep billing activation and the provider checkout receipt separate. This change does not provision or repoint a Cloudflare route.
