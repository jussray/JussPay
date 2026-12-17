import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import worker from '../worker.mjs';
const origin='https://jusspay.jussco.company';
const nav={SITE_PUBLIC_NAV_ENABLED:'true'};
const auth={...nav,SITE_ACCOUNT_SIGNIN_ENABLED:'true',SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',AUTH:{fetch:async()=>{throw Error('unexpected identity request')}}};
const get=(path,env=nav,init)=>worker.fetch(new Request(origin+path,init),env);
test('all four public destinations are real informational pages',async()=>{
 for(const [path,title] of [['/explore','Explore JussPay'],['/pricing','Pricing'],['/solutions','Solutions'],['/support','Support']]){
  const response=await get(path);
  assert.equal(response.status,200,path);
  assert.match(await response.text(),new RegExp('<h1>'+title+'</h1>'));
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.equal(await (await get(path,nav,{method:'HEAD'})).text(),'');
  assert.equal((await get(path,nav,{method:'POST'})).status,405);
 }
});
test('existing six buttons navigate on capture without activating placeholder dialogs',async()=>{
 const response=await get('/public-nav.js');assert.equal(response.status,200);
 let listener, destination;
 runInNewContext(await response.text(),{
  document:{addEventListener(type,fn,capture){assert.equal(type,'click');assert.equal(capture,true);listener=fn;}},
  location:{assign(value){destination=value;}}
 });
 for(const [label,enter,info,expected] of [['Sign In',true,'','/sign-in'],['Create Account',true,'','/create-account'],['Explore JussPay',false,'Explore JussPay','/explore'],['Pricing',false,'Pricing','/pricing'],['Solutions',false,'Solutions','/solutions'],['Support',false,'Support','/support']]){
  let stopped=false;destination=undefined;
  listener({target:{closest:()=>({textContent:label,dataset:{info},hasAttribute:()=>enter})},preventDefault(){},stopImmediatePropagation(){stopped=true}});
  assert.equal(destination,expected);assert.equal(stopped,true);
 }
 destination=undefined;listener({target:{closest:()=>({textContent:'Close',dataset:{},hasAttribute:()=>false})},preventDefault(){throw Error('unrelated control intercepted')}});assert.equal(destination,undefined);
});
test('sign-in uses existing account route only when configured, registration is independent and explicit',async()=>{
 assert.equal((await get('/sign-in')).status,503);
 const signed=await get('/sign-in',auth);
 assert.equal(signed.status,302);assert.equal(signed.headers.get('location'),'/account');
 assert.equal((await get('/create-account',auth)).status,503);
 const enabled={...auth,SITE_ACCOUNT_REGISTRATION_ENABLED:'true'};
 const signup=await get('/create-account',enabled);
 assert.equal(signup.status,200);assert.match(await signup.text(),/autocomplete="new-password"/);
 const config=await get('/create-account/config',enabled);
 assert.deepEqual(await config.json(),{url:auth.SUPABASE_URL,key:auth.SUPABASE_PUBLISHABLE_KEY});
 const js=await get('/create-account.js',enabled);
 assert.equal(js.status,200);const code=await js.text();assert.doesNotThrow(()=>new Function(code));assert.match(code,/auth\/v1\/signup/);assert.doesNotMatch(code,/\/api\/account\/checkout/);
});
test('routes reject unsafe configurations and preserve private payment boundary',async()=>{
 const enabled={...auth,SITE_ACCOUNT_REGISTRATION_ENABLED:'true'};
 assert.equal((await get('/create-account',{...enabled,SUPABASE_PUBLISHABLE_KEY:'sb_secret_fixture'})).status,503);
 assert.equal((await get('/create-account?next=https://example.invalid',enabled)).status,404);
 assert.equal((await get('/create-account/config',enabled,{method:'POST'})).status,405);
 assert.equal((await get('/checkout',enabled)).status,404);
 assert.equal((await get('/account/session',enabled)).status,401);
 assert.equal((await get('/explore',{})).status,404);
});
