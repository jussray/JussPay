// Founder-approved native Cloudflare Gateway pricing only (not Stripe or subscriptions).
export const GATEWAY_TIERS = Object.freeze([
  Object.freeze({ id: 'basic', cents: 25 }),
  Object.freeze({ id: 'standard', cents: 50 }),
  Object.freeze({ id: 'advanced', cents: 75 }),
  Object.freeze({ id: 'premium', cents: 100 }),
]);
export const GATEWAY_HOST = 'paid.jussco.company'; // proposed isolated host; no DNS created
const PREFIX = '/api/gateway/resources/';
export function gatewayPrice(tier) {
  const item = GATEWAY_TIERS.find(t => t.id === tier);
  if (!item) throw new Error('Unknown paid tier');
  return { tier: item.id, currency: 'USD', cents: item.cents, atomicUnits: String(item.cents * 10000) };
}
export function gatewayPriceCatalog() {
  return { provider: 'cloudflare-monetization-gateway', currency: 'USD',
    billing: 'per-request', freeTier: false, minimumCents: 25, maximumCents: 100,
    tiers: GATEWAY_TIERS.map(t => gatewayPrice(t.id)) };
}

// Only fixed-price rules for explicitly selected, isolated, non-sensitive GET resources.
// Never generate a wildcard or put payment rules on existing app or Stripe routes.
function allowedPath(path) {
  return typeof path === 'string' && path.startsWith(PREFIX) &&
    /^[a-z0-9][a-z0-9-]{0,79}$/.test(path.slice(PREFIX.length));
}

// Produce disabled provider-rule candidates only. This function never calls a provider,
// replaces an existing ruleset, accepts a wallet from a payment request, or enables billing.
export function planGatewayRules({ wallet, resources } = {}) {
  if (typeof wallet !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(wallet) || /^0x0{40}$/i.test(wallet))
    throw new Error('An approved receiving wallet is required');
  if (!Array.isArray(resources) || resources.length === 0) throw new Error('Approved resources required');
  const seen = new Set();
  return { rules: Array.from(resources, resource => {
    if (!resource || !allowedPath(resource.path) || seen.has(resource.path))
      throw new Error('Resource must be unique and within the isolated paid API namespace');
    seen.add(resource.path);
    const price = gatewayPrice(resource.tier);
    return { enabled: false, scheme: 'exact', address: wallet,
      price: price.atomicUnits,
      expression: '(http.host eq "' + GATEWAY_HOST + '" and http.request.method eq "GET" and http.request.uri.path eq "' + resource.path + '" and http.request.uri.query eq "")',
      description: 'Juss & Co Gateway: ' + price.tier + ' (' + price.cents + ' cents USD)' };
  }) };
}

// Invoke ONLY after validating the JWT signature against Cloudflare's pinned JWKS,
// Ed25519 algorithm and required time claims at the origin. This is a pricing/scope
// check, not JWT verification or a settlement receipt.
export function assertVerifiedGatewayPrice(claims, resource) {
  if (!resource || !allowedPath(resource.path)) throw new Error('Unapproved resource');
  const price = gatewayPrice(resource.tier);
  if (!claims || claims.scheme !== 'exact' || claims.amount !== price.atomicUnits ||
      claims.aud !== 'https://' + GATEWAY_HOST + resource.path)
    throw new Error('Gateway amount, scheme or audience mismatch');
  return price;
}
