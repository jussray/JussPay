import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reconcile} from '../public/payout-check.mjs';
import worker from '../worker.mjs';
const fixture={confirmed:true,scope:'single_full_settlement',currency:'USD',receivedCurrency:'USD',gross:'10000',split:'70',pre:'10',post:'5',flat:'50',advance:'2000',advanceRate:'100',received:'3500',noDeductions:false};
test('synthetic difference and exact match',()=>{
  assert.deepEqual(reconcile(fixture),{state:'variance',expected:393500n,received:350000n,gap:43500n,recouped:200000n,timing:'not_assessed'});
  assert.equal(reconcile({...fixture,received:'3,935.00'}).state,'match');
  assert.equal(reconcile({...fixture,split:'70.5'}).expected,397775n);
});
test('invalid inputs never become monetary findings',()=>{
  for(const patch of [{receivedCurrency:'CAD'},{received:'3,,500'},{received:100},{advanceRate:'101'},{gross:''},{split:'170'},{confirmed:false},{noDeductions:true},{scope:'installment'},{due:'2026-02-30',asOf:'2026-03-01'},{due:'2026-12-30'}]){
    assert.equal(reconcile({...fixture,...patch}).state,'needs_review');
  }
});
test('missing record and explicitly supplied deadline stay distinct',()=>{
  const outcome=reconcile({...fixture,received:'',due:'2026-12-10',asOf:'2026-12-11'});
  assert.equal(outcome.state,'payment_unverified');
  assert.equal(outcome.timing,'past_due_date');
  assert.equal(Object.hasOwn(outcome,'gap'),false);
  assert.equal(reconcile({...fixture,due:'2026-12-10',asOf:'2026-12-10'}).timing,'on_or_before_due_date');
});
test('route is isolated, local-only, and allows just GET and HEAD',async()=>{
  const calls=[];
  const env={ASSETS:{fetch:req=>{const path=new URL(req.url).pathname;calls.push(path);return new Response(readFileSync(new URL('../public'+path,import.meta.url)));}},get AUTH(){throw Error('no auth calls');},get BILLING_API(){throw Error('no billing calls');}};
  const fetch=(path,method='GET')=>worker.fetch(new Request('https://jusspay.jussco.company'+path,{method}),env);
  const html=await fetch('/payout-check');assert.equal(html.status,200);assert.match(await html.text(),/Artist Payout Check/);
  assert.match(html.headers.get('content-security-policy'),/connect-src 'none'/);
  assert.equal(html.headers.get('cache-control'),'no-store');
  const script=await fetch('/payout-check.js');assert.match(script.headers.get('content-type'),/javascript/);
  assert.equal(await (await fetch('/payout-check','HEAD')).text(),'');
  assert.equal((await fetch('/payout-check','POST')).status,405);
  assert.equal(calls.length,3);
});

test('recoupment rate is bounded and distinct from outstanding advance',()=>{
  const half=reconcile({...fixture,advance:'5000',advanceRate:'50'});
  assert.equal(half.recouped,296750n);
  assert.equal(half.expected,296750n);
  assert.equal(reconcile({...fixture,advanceRate:'0'}).expected,593500n);
});
