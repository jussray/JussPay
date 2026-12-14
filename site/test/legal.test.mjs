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

for(const enabled of [false,true]) test('public homepage legal review navigation is '+(enabled?'explicitly enabled':'disabled by default'),async()=>{
 const original=globalThis.HTMLRewriter;
 const appended=[];
 globalThis.HTMLRewriter=class{
  on(selector,handler){handler.element({append:(html,options)=>{assert.equal(options.html,true);appended.push({selector,html});}});return this;}
  transform(response){return response;}
 };
 try{
  const response=await worker.fetch(new Request(origin+'/'),{LEGAL_DRAFT_NAV_ENABLED:String(enabled),ASSETS:{fetch:async request=>{
   assert.equal(new URL(request.url).pathname,'/index.html');
   return new Response('<!doctype html><html><head></head><body></body></html>');
  }}});
  assert.equal(response.status,200);
  const body=appended.filter(x=>x.selector==='body').map(x=>x.html).join('');
  if(enabled){assert.match(body,/href="\/terms"/);assert.match(body,/href="\/privacy"/);assert.match(body,/review draft/i);}
  else{assert.doesNotMatch(body,/href="\/(terms|privacy)"/);assert.doesNotMatch(body,/Legal information/);}
  assert.doesNotMatch(body,/href="\/account"/);
 }finally{if(original===undefined)delete globalThis.HTMLRewriter;else globalThis.HTMLRewriter=original;}
});
