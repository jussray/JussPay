# PromptOS Apple identity candidate

Status: isolated source and synthetic tests only. The adapter calls a fixed private PromptOS service binding and accepts only the PromptOS read-entitlements identity scope. It never grants access, creates an order, charges a customer, merges accounts or changes existing Google identity keys.

The current billing worker is unchanged. Do not mount the adapter in the general authentication path: a product-bound Apple session must not authorize generic checkout, account portals or any other product. A later reviewed integration needs an explicit product-filtered entitlement read and durable, verified private service binding. Keep both activation flags disabled until live identity, storage, revocation and tenant isolation checks pass. Existing payment state stays under JussPay.

Rollback: omit this candidate from the release. No storage or production settings were changed by staging it.

The isolated identity adapter bounds the entire private request and response body to three seconds. A timeout or dropped response returns an identity-unavailable error and does not fall back to another identity or authorize a payment. The deadline is not proof of a live service binding or production activation.
