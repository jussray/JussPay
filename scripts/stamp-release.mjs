// Stamp the exact Git commit into the Cloudflare production Worker at build time.
// No credentials or runtime bindings are read or changed.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { JBH_RUNTIME_AUTHORITY_NAMES } from '../src/jbh-live-policy.mjs';

export function stampReleaseConfig(raw, sha) {
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error('WORKERS_CI_COMMIT_SHA must be a full lowercase Git SHA');
  }
  const cfg = JSON.parse(raw);
  const declaresRuntimeAuthority = value => {
    if (typeof value === 'string') return JBH_RUNTIME_AUTHORITY_NAMES.includes(value);
    return Boolean(value && typeof value === 'object' && Object.entries(value)
      .some(([key, item]) => JBH_RUNTIME_AUTHORITY_NAMES.includes(key) || declaresRuntimeAuthority(item)));
  };
  if (declaresRuntimeAuthority(cfg)) throw new Error('Runtime payment authority must not be declared in release config');
  // Founder-approved enablement (Ray, 2026-12-18; reaffirmed 2026-12-20:
  // "stop flipping my switches"): these five production switches are ON by
  // her order. A deploy must preserve them; stamping refuses any config
  // that would roll one back to false. APPROVED_PLANS stays the separate
  // purchasability gate and JBH live charges stay separately approved.
  const FOUNDER_APPROVED_ON = ['STRIPE_LIVE', 'PAYMENTS_ENABLED',
    'INTRODUCTORY_OFFERS_ENABLED', 'LIVE_INTRODUCTORY_OFFERS_ENABLED',
    'PROMPTOS_SITE_BILLING_ENABLED'];
  if (!cfg?.vars || cfg.name !== 'jusspay' ||
      cfg.vars.JBH_LIVE_CHARGES_APPROVED !== 'false' ||
      FOUNDER_APPROVED_ON.some(key => cfg.vars[key] !== 'true')) {
    throw new Error('Refusing to stamp production settings that flip a founder-approved switch off');
  }
  const preview = cfg.previews;
  if (!preview?.vars || preview.services ||
      ['STRIPE_LIVE', 'PAYMENTS_ENABLED', 'JBH_ORDERS_ENABLED', 'JBH_STRIPE_LIVE',
       'JBH_LIVE_CHARGES_APPROVED', 'JBH_PRIVATE_RECEIPTS_ENABLED']
        .some(key => preview.vars[key] !== 'false')) {
    throw new Error('Refusing to stamp unsafe preview configuration');
  }
  cfg.vars.RELEASE_SHA = sha;
  return JSON.stringify(cfg, null, 2) + '\n';
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.env.WORKERS_CI_BRANCH !== 'main' || process.env.WORKERS_CI !== '1') {
    throw new Error('Only the Cloudflare Workers Builds main release can stamp production');
  }
  const configPath = new URL('../wrangler.jsonc', import.meta.url);
  const stamped = stampReleaseConfig(readFileSync(configPath, 'utf8'), process.env.WORKERS_CI_COMMIT_SHA);
  writeFileSync(configPath, stamped);
  console.log('Stamped JussPay production release at', process.env.WORKERS_CI_COMMIT_SHA);
}
