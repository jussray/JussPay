// Merchant attribution only. A registry match never approves an offer, a charge,
// a Stripe account credential, a deployment or settlement. No fallback merchant.
export const STRIPE_MERCHANTS = Object.freeze({
  jussco: Object.freeze({accountId:'acct_1U4xNyRs4gw4sfJH'}),
  jbh: Object.freeze({accountId:'acct_1TfbELRp7J40bCrl'}),
});

const core = Object.freeze({merchant:'jussco', lane:'core', activationAuthorized:false});
const beauty = Object.freeze({merchant:'jbh', lane:'isolated-hair', activationAuthorized:false});
const story = Object.freeze({merchant:'jussco', lane:'mapping-only', activationAuthorized:false});
const truth = Object.freeze({merchant:'jussco', lane:'sandbox-proof-only', activationAuthorized:false});
const bip = Object.freeze({merchant:'sekret-bip', lane:'hold-unverified', activationAuthorized:false});
const hold = Object.freeze({merchant:null, lane:'hold-unverified', activationAuthorized:false});

const PROJECT_ROUTES = Object.freeze({
  jusspay:core, fcr:core, sol:core, chief:core, thinktank:core, promptos:core, exact_match:core,
  protect_one:core, protect_two:core, protect_one_business:core, protect_two_business:core,
  storyengine:story, medusa:story, gridproof:story, watertruth:story, truthweaver:truth, jbh:beauty,
  bip, parent_bridge:bip, jbh_original:hold, jbh_possible_duplicate:hold,
});

export function merchantRoute(project) {
  return typeof project==='string' && Object.hasOwn(PROJECT_ROUTES,project) ? PROJECT_ROUTES[project] : null;
}

// Both contexts receive server-owned configuration. Never take account values
// from a browser, checkout metadata, receipts or Stripe-Account request headers.
export function sandboxAccountConflicts(lane, accountId, env) {
  if(lane!=='jussco'&&lane!=='jbh')return true;
  const other = lane==='jussco'?'jbh':'jussco';
  if(accountId===STRIPE_MERCHANTS[other].accountId)return true;
  if(lane==='jussco')return env.JBH_STRIPE_LIVE==='false' && env.JBH_TEST_ACCOUNT_ID===accountId;
  if(env.STRIPE_LIVE!=='false')return false;
  let coreConfig;try{coreConfig=JSON.parse(env.TEST_STRIPE_CONFIG||'null');}catch{return false;}
  return coreConfig?.approved===true && coreConfig.accountId===accountId;
}
