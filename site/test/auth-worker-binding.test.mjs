import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const config=JSON.parse(readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'));
test('public Worker routes authenticated sessions through a private AUTH service',()=>{
  assert.equal(config.name,'jusspay-public');
  assert.equal(config.assets?.run_worker_first,true);
  assert.deepEqual(config.services,[{binding:'AUTH',service:'jusspay-auth'}]);
  assert.equal(config.workers_dev,false);
  assert.equal(config.preview_urls,false);
  assert.equal(config.vars?.FOUNDER_SUBJECT,undefined);
});
