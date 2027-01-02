import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('JussPay public founder OS registrations expose no payment methods or execution authority',()=>{
 for(const id of ['superthink','superspeed','makeover']){
  const text=readFileSync(`skills/local-jusspay-${id}/SKILL.md`,'utf8');
  assert.match(text,/Public command identifier only/);
  assert.match(text,/executionAllowed: false/);
  assert.match(text,/private founder-controlled source/);
  assert.doesNotMatch(text,/## Tiers|## Framework|## Invocation prompt/);
 }
});
