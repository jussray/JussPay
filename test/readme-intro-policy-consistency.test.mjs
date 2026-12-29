import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const assertApprovedScopedPolicy = (text) => {
  assert.match(text, /Founder-approved PromptOS pricing includes \$1 USD plus applicable tax once for the first calendar month of eligible new account use/i);
  assert.match(text, /selected recurring tier only with separate, explicit renewal consent/i);
  assert.match(text, /Everyday \$6\.99\/month, Pro \$12\.99\/month, Business \$29\.99\/month subject to verified team\/governance functionality, and Enterprise by contact/i);
  assert.match(text, /Pricing approval is not live activation/i);
  assert.match(text, /keep introductory-offer and payment switches false/i);
  assert.match(text, /Do not extend PromptOS pricing to another product without its own approved terms/i);
  assert.doesNotMatch(text, /No \$1 first-month trial or introductory offer is authorized\./i);
};

test('README and safety gate preserve current scoped approval and separate live activation', () => {
  for (const name of ['../README.md','../PAYMENT_SAFETY_GATE.md']) {
    assertApprovedScopedPolicy(readFileSync(new URL(name, import.meta.url),'utf8'));
  }
});

test('policy checks reject the obsolete blanket denial and incomplete scope', () => {
  const document = readFileSync(new URL('../README.md',import.meta.url),'utf8');
  assert.throws(() => assertApprovedScopedPolicy(document + '\nNo $1 first-month trial or introductory offer is authorized.'));
  assert.throws(() => assertApprovedScopedPolicy(document.replace('Pricing approval is not live activation','')));
  assert.throws(() => assertApprovedScopedPolicy(document.replace('separate, explicit renewal consent','automatic renewal')));
});
