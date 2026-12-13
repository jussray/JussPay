import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));

test('JussPay tracing is sampled at the approved 10 percent and redacts query strings', () => {
  assert.equal(config.name, 'jusspay');
  assert.equal(config.observability?.traces?.enabled, true);
  assert.equal(config.observability?.traces?.head_sampling_rate, 0.1);
  assert.equal(config.observability?.traces?.persist, true);
  assert.equal(config.observability?.redact_query_string, true);
});

test('JussPay trace configuration must not enable Workers Logs', () => {
  assert.equal(config.observability?.logs?.enabled, false);
  assert.equal(config.observability?.logs?.invocation_logs, false);
  assert.equal(config.observability?.logs?.persist, false);
});
