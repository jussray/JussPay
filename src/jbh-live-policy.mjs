export const JBH_RUNTIME_AUTHORITY_NAMES = Object.freeze([
  'JBH_FOUNDER_LIVE_APPROVAL',
  'JBH_LIVE_EMERGENCY_STATE',
]);

// Separately administered production secrets. No fallback to deploy-time vars.
export function jbhFounderApproved(env) {
  return env.JBH_STRIPE_LIVE === 'true' &&
    env.JBH_STOREFRONT_ORIGIN === 'https://jussbeautifulhair.com' &&
    env.JBH_FOUNDER_LIVE_APPROVAL === 'approved-v1' &&
    env.JBH_LIVE_EMERGENCY_STATE === 'clear-v1';
}
