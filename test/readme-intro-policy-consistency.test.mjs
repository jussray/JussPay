import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const assertNoConflictingIntroPolicy = (text) => {
  const explicitlyDenied = /No \$1 first-month trial or introductory offer is authorized\./i.test(text);
  const currentPolicyClaimsApproval = /\$1 first[- ]month (?:trial|introductory[- ]offer) policy\s+is\s+approved\b/i.test(text);
  assert.ok(explicitlyDenied, 'current introductory checkout hold must be explicit');
  assert.equal(currentPolicyClaimsApproval, false, 'README claims current approval while introductory offers are prohibited');
};

test('JussPay README does not present the held $1 offer as approved', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assertNoConflictingIntroPolicy(readme);
});

test('policy guard catches the old approval claim and ignores historical explanations', () => {
  const denial = 'No $1 first-month trial or introductory offer is authorized.';
  assert.throws(() => assertNoConflictingIntroPolicy(
    'The $1 first-month introductory-offer policy is approved as a pricing rule.\n' + denial
  ), /claims current approval/);
  assert.doesNotThrow(() => assertNoConflictingIntroPolicy(
    'The README previously described the $1 first-month policy as approved.\n' + denial
  ));
});
