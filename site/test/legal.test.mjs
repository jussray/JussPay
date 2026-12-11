import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import worker from '../worker.mjs';
const origin='https://jusspay.jussco.company';
const env={ASSETS:{fetch:async request=>{
 const path=new URL(request.url).pathname;
 assert.ok(['/terms.html','/privacy.html'].includes(path),path);
 const html=await readFile(new URL('../public'+path,import.meta.url),'utf8');
 return new Response(html,{headers:{'content-type':'text/html'}});
}}};
for(const [name,heading] of [['terms','Terms and Conditions'],['privacy','Privacy Notice']]){
 for(const suffix of ['','.html']){
  const path='/'+name+suffix;
  test(path+' serves a labeled review draft without auth or billing',async()=>{
   const r=await worker.fetch(new Request(origin+path),env);
   assert.equal(r.status,200);assert.match(await r.text(),new RegExp(heading));assert.equal(r.headers.get('x-robots-tag'),'noindex');assert.equal(r.headers.get('x-content-type-options'),'nosniff');assert.equal(r.headers.get('cache-control'),'no-store');
  });
  test(path+' supports HEAD and rejects POST',async()=>{
   const head=await worker.fetch(new Request(origin+path,{method:'HEAD'}),env);
   assert.equal(head.status,200);assert.equal(await head.text(),'');
   const post=await worker.fetch(new Request(origin+path,{method:'POST'}),env);
   assert.equal(post.status,405);
  });
 }
}
test('unknown public routes remain closed',async()=>assert.equal((await worker.fetch(new Request(origin+'/legal-unknown'),env)).status,404));
