import test from 'node:test';
import assert from 'node:assert/strict';
import {jbhFounderApproved} from '../src/jbh-live-policy.mjs';
import {stampReleaseConfig} from '../scripts/stamp-release.mjs';
import {readFileSync} from 'node:fs';

const ownerSecrets={
  JBH_FOUNDER_LIVE_APPROVAL:'approved-v1',
  JBH_LIVE_EMERGENCY_STATE:'clear-v1',
};
const config=readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
const vars=JSON.parse(config).vars;

test('a normal release stamp changes no independently administered authority',()=>{
  assert.equal(jbhFounderApproved(vars),false);
  assert.equal(jbhFounderApproved({...vars,...ownerSecrets}),true);
  const next=JSON.parse(stampReleaseConfig(config,'a'.repeat(40))).vars;
  assert.equal(jbhFounderApproved(next),false);
  assert.equal(jbhFounderApproved({...next,...ownerSecrets}),true);
  assert.equal(jbhFounderApproved({...next,...ownerSecrets,JBH_LIVE_EMERGENCY_STATE:'halt-v1'}),false);
});

test('fail closed on missing, legacy, malformed or nonproduction approval',()=>{
  assert.equal(jbhFounderApproved({...vars,JBH_LIVE_CHARGES_APPROVED:'true'}),false);
  assert.equal(jbhFounderApproved({...vars,JBH_FOUNDER_LIVE_APPROVAL:'approved-v1'}),false);
  assert.equal(jbhFounderApproved({...vars,...ownerSecrets,JBH_LIVE_EMERGENCY_STATE:'clear'}),false);
  assert.equal(jbhFounderApproved({...vars,...ownerSecrets,JBH_FOUNDER_LIVE_APPROVAL:undefined}),false);
  assert.equal(jbhFounderApproved({...vars,...ownerSecrets,JBH_STRIPE_LIVE:'false'}),false);
  assert.equal(jbhFounderApproved({...vars,...ownerSecrets,JBH_STOREFRONT_ORIGIN:'https://preview.invalid'}),false);
});
