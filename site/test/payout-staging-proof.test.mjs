import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../worker.mjs';
import {verifyPayoutStaging} from '../../scripts/verify-payout-check-staging.mjs';
// Local stand-in for Cloudflare HTMLRewriter; route bodies still use the real Worker.
globalThis.HTMLRewriter=class {on(){return this;} transform(response){return response;}};
const sha='ba49bb3b861b7024805c947784a53541311c069e';
const qa='https://jusspay-public-qa.example.workers.dev';
const pass=async (url,opt)=>worker.fetch(new Request(url,opt),{
  PUBLIC_RELEASE_SHA:sha, ASSETS:{fetch(request){
    const path=new URL(request.url).pathname;
    return new Response(readFileSync(new URL('../public'+(path==='/'?'/index.html':path),import.meta.url)));
  }}
});
test('exact Worker and assets satisfy staging proof',async()=>{
  assert.deepEqual(await verifyPayoutStaging(qa,sha,pass),{ok:true,sha});
});
test('refuses canonical host without sending a request',async()=>{
  assert.equal((await verifyPayoutStaging('https://jusspay.jussco.company',sha,()=>assert.fail())).reason,'invalid_staging_origin');
});
test('rejects noncanonical input before the URL parser or network',async()=>{
  for (const origin of [
    qa + '/nested', qa + '/.', qa + '//', qa + '?', qa + '#',
    qa + ':443', qa + '\n', qa.replace('https://','https://viewer@'),
    qa.replace('https:','http:'), qa.replace('qa.','qa%2E'), ' ' + qa
  ]) {
    let calls=0;
    const result=await verifyPayoutStaging(origin,sha,()=>{calls++;throw Error('unexpected fetch');});
    assert.equal(result.reason,'invalid_staging_origin');
    assert.equal(calls,0);
  }
  assert.deepEqual(await verifyPayoutStaging(qa+'/',sha,pass),{ok:true,sha});
});
test('refuses stale release before trying calculator assets',async()=>{
  assert.equal((await verifyPayoutStaging(qa,'f'.repeat(40),pass)).reason,'commit_mismatch');
});
test('does not accept an asset whose bytes changed',async()=>{
  const changed=async (url,opt)=>{
    const r=await pass(url,opt);
    return url.pathname==='/payout-check.js'?new Response('// old',{headers:r.headers}):r;
  };
  assert.equal((await verifyPayoutStaging(qa,sha,changed)).reason,'staged_asset_differs');
});
test('missing no-network boundary blocks staging',async()=>{
  const changed=async (url,opt)=>{
    const r=await pass(url,opt);
    if (url.pathname==='/payout-check'){
      const h=new Headers(r.headers);h.delete('content-security-policy');
      return new Response(r.body,{headers:h});
    } return r;
  };
  assert.equal((await verifyPayoutStaging(qa,sha,changed)).reason,'calculator_can_connect');
});
test('detects release drift between first and last witness',async()=>{
  let seen=0;
  const changed=async (url,opt)=>url.pathname==='/'&&++seen===2?new Response('stale'):pass(url,opt);
  assert.equal((await verifyPayoutStaging(qa,sha,changed)).reason,'commit_moved');
});
