import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../src/worker.mjs';

test('production wrangler config enables persisted observability at top level',()=>{
  const cfg=readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
  const top=cfg.slice(0,cfg.indexOf('"previews"'));
  assert.match(top,/"observability":\s*\{[^}]*"enabled": true/s);
  assert.match(top,/"logs":\s*\{[^}]*"persist": true/s);
});

test('unexpected fetch failure emits metadata-only receipt and fail-closed 500',async()=>{
  const lines=[]; const orig=console.error; console.error=(...a)=>lines.push(a.join(' '));
  try{
    const res=await worker.fetch(new Request('https://jusspay.example/checkout?token=should-not-log',{method:'POST',body:'{"secret":"should-not-log"}',headers:{'content-type':'application/json'}}),{});
    assert.ok(res.status>=400);
    const joined=lines.join('\n');
    assert.ok(!joined.includes('should-not-log'),'receipt must never contain query/body/secret');
    for(const line of lines){const r=JSON.parse(line);assert.equal(r.event,'jusspay_fetch_error');assert.ok(r.status>=500);assert.ok(!('url' in r)&&!('body' in r)&&!('headers' in r));}
  }finally{console.error=orig;}
});
