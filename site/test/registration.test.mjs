import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {publicAuthConfig} from '../billing.mjs';
const script=readFileSync(new URL('../public/account.js',import.meta.url),'utf8');
const config={url:'https://example.supabase.co',key:'sb_publishable_synthetic',registrationEnabled:true};
async function client({enabled=true,response={id:'synthetic-user'},status=200}={}){
  const events=new Map(),calls=[],elements=new Map();
  const get=id=>{if(!elements.has(id))elements.set(id,{hidden:true,disabled:true,textContent:'',elements:{email:{value:'test@example.invalid'},password:{value:'synthetic-password'}},replaceChildren(){},addEventListener(event,fn){events.set(id+':'+event,fn);}});return elements.get(id);};
  runInNewContext(script,{document:{getElementById:get},fetch:async(url,init)=>{calls.push({url,init});if(url==='/api/account/config')return Response.json({...config,registrationEnabled:enabled});if(url===config.url+'/auth/v1/signup')return Response.json(response,{status});throw Error('Unexpected request: '+url);},URL,Intl});
  await new Promise(resolve=>setImmediate(resolve));
  const submit=()=>events.get('register:submit')({preventDefault(){},currentTarget:get('register')});
  return {get,calls,submit};
}
test('registration is exposed only through explicit sandbox opt-in',()=>{
  const env={SUPABASE_URL:config.url,SUPABASE_PUBLISHABLE_KEY:config.key,SITE_REGISTRATION_ENABLED:'true'};
  assert.equal(publicAuthConfig(env).registrationEnabled,undefined);
  assert.equal(publicAuthConfig({...env,SITE_BILLING_MODE:'sandbox'}).registrationEnabled,true);
  assert.equal(publicAuthConfig({...env,SITE_BILLING_MODE:'sandbox',SITE_REGISTRATION_ENABLED:'false'}).registrationEnabled,undefined);
});
test('disabled registration remains hidden and sends no signup request',async()=>{
  const c=await client({enabled:false});assert.equal(c.get('register-panel').hidden,true);
  await c.submit();assert.equal(c.calls.length,1);
});
test('signup uses configured provider, never opens account, clears password',async()=>{
  const c=await client();assert.equal(c.get('register-panel').hidden,false);await c.submit();
  assert.equal(c.calls.length,2);assert.equal(c.calls[1].url,config.url+'/auth/v1/signup');
  assert.deepEqual(JSON.parse(c.calls[1].init.body),{email:'test@example.invalid',password:'synthetic-password'});
  assert.equal(c.calls[1].init.redirect,'error');assert.equal(c.calls[1].init.credentials,'omit');
  assert.equal(c.get('private').hidden,true);assert.equal(c.get('register').elements.password.value,'');
  assert.match(c.get('status').textContent,/confirm/i);
});
test('unexpected provider session is never adopted and disables registration',async()=>{
  const c=await client({response:{access_token:'synthetic-token'}});await c.submit();
  assert.equal(c.get('private').hidden,true);assert.equal(c.get('signup').disabled,true);
  assert.match(c.get('status').textContent,/unavailable/i);await c.submit();assert.equal(c.calls.length,2);
});
test('provider failure does not disclose raw errors or unlock account',async()=>{
  const c=await client({response:{message:'private provider diagnostic'},status:429});await c.submit();
  assert.equal(c.get('private').hidden,true);assert.doesNotMatch(c.get('status').textContent,/private provider diagnostic/);
  assert.equal(c.get('register').elements.password.value,'');
});
