import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import worker from '../worker.mjs';

const html=await readFile(new URL('../public/terms.html',import.meta.url),'utf8');
const origin='https://jusspay.jussco.company';
const env={ASSETS:{fetch:async request=>{
  assert.equal(new URL(request.url).pathname,'/terms.html');
  assert.equal(request.method,'GET');
  return new Response(html,{status:200});
}}};

test('terms aliases are public, read-only HTML with security headers',async()=>{
  for(const path of ['/terms','/terms.html']){
    const response=await worker.fetch(new Request(origin+path),env);
    assert.equal(response.status,200);
    assert.match(response.headers.get('content-type'),/^text\/html/);
    assert.equal(response.headers.get('x-content-type-options'),'nosniff');
    assert.equal(response.headers.get('x-frame-options'),'DENY');
    assert.match(await response.text(),/JussPay Terms and Conditions/);
    const head=await worker.fetch(new Request(origin+path,{method:'HEAD'}),env);
    assert.equal(head.status,200);
    assert.equal(await head.text(),'');
    assert.equal((await worker.fetch(new Request(origin+path,{method:'POST'}),env)).status,405);
  }
});
test('terms cannot substitute for checkout or expose other routes',async()=>{
  for(const path of ['/terms/unknown','/terms.js','/checkout','/webhook']){
    assert.equal((await worker.fetch(new Request(origin+path),env)).status,404);
  }
});
test('missing terms assets are not reported as successful',async()=>{
  const response=await worker.fetch(new Request(origin+'/terms'),{ASSETS:{fetch:async()=>new Response('missing',{status:404})}});
  assert.equal(response.status,404);
});
