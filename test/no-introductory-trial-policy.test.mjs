import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const readme = read('../README.md');
const safety = read('../PAYMENT_SAFETY_GATE.md');
const wrangler = read('../wrangler.jsonc');

test('founder pricing policy does not authorize a $1 first-month trial', () => {
  for (const document of [readme, safety]) {
    assert.match(document, /No \$1 first-month trial or introductory offer is authorized\./i);
    assert.doesNotMatch(document, /eligible (?:new )?(?:app )?subscriptions? (?:require|start at) an? \$1/i);
    assert.doesNotMatch(document, /first invoice (?:is|at|paid at) exactly? \$1/i);
  }
});

test('production and preview introductory-offer switches remain off', () => {
  const production = wrangler.split('"previews"')[0];
  const preview = wrangler.slice(wrangler.indexOf('"previews"'));
  for (const section of [production, preview]) {
    assert.match(section, /"INTRODUCTORY_OFFERS_ENABLED": "false"/);
    assert.match(section, /"LIVE_INTRODUCTORY_OFFERS_ENABLED": "false"/);
  }
});
