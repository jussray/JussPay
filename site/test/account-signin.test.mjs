import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.mjs';

const origin = 'https://jusspay.jussco.company';
const config = {
  SITE_ACCOUNT_SIGNIN_ENABLED: 'true',
  SUPABASE_URL: 'https://fixture.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  AUTH: {fetch: async () => { throw new Error('No identity submitted in this test'); }},
};
const request = (path, init) => new Request(origin + path, init);

test('sign-in is independently available with billing disabled', async () => {
  const page = await worker.fetch(request('/account'), config);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /type="password"/);
  assert.match(html, /\/account\.js/);
  assert.doesNotMatch(html, /checkout|Create account|Manage billing/i);
  assert.match(page.headers.get('content-security-policy'), /form-action 'none'/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  const js = await worker.fetch(request('/account.js'), config);
  assert.equal(js.status, 200);
  assert.match(await js.text(), /\/account\/session/);
  const c = await worker.fetch(request('/account/config'), config);
  assert.deepEqual(await c.json(), {url:config.SUPABASE_URL,key:config.SUPABASE_PUBLISHABLE_KEY});
});

test('missing or unsafe identity configuration fails closed', async () => {
  for (const env of [
    {...config, AUTH: undefined},
    {...config, SUPABASE_URL: 'https://unapproved.example'},
    {...config, SUPABASE_PUBLISHABLE_KEY:'sb_secret_fixture'},
  ]) {
    assert.equal((await worker.fetch(request('/account'), env)).status, 503);
    assert.equal((await worker.fetch(request('/account/config'), env)).status, 503);
  }
  assert.equal((await worker.fetch(request('/account'), {})).status, 404);
});

test('sign-in does not expose payment or write endpoints', async () => {
  assert.equal((await worker.fetch(request('/account', {method:'POST'}),config)).status,405);
  assert.equal((await worker.fetch(request('/account/config?provider=other'),config)).status,404);
  assert.equal((await worker.fetch(request('/api/account/checkout',{method:'POST'}),config)).status,503);
  assert.equal((await worker.fetch(request('/account/session'),config)).status,401);
});


test('password recovery is reachable without enabling billing and keeps callback data out of HTML', async () => {
  const page = await worker.fetch(request('/account'), config);
  assert.match(await page.text(), /Forgot password/);
  const reset = await worker.fetch(request('/account/reset?code=synthetic-one-time-code'), config);
  assert.equal(reset.status, 200);
  assert.equal(reset.headers.get('referrer-policy'), 'no-referrer');
  const html = await reset.text();
  assert.match(html, /Reset password/);
  assert.doesNotMatch(html, /synthetic-one-time-code/);
  assert.equal((await worker.fetch(request('/account/reset?next=https://external.example'),config)).status,404);
  assert.equal((await worker.fetch(request('/account/reset',{method:'POST'}),config)).status,405);
  assert.equal((await worker.fetch(request('/account/reset'),{})).status,404);
  const script = await worker.fetch(request('/account/reset.js'), config);
  assert.equal(script.status, 200);
  const code = await script.text();
  assert.doesNotThrow(() => new Function(code));
  assert.match(code, /code_challenge/);
  assert.match(code, /grant_type=pkce/);
  assert.match(code, /code_verifier/);
  assert.doesNotMatch(code, /\/api\/account\/checkout|\/account\/session/);
});

test('social providers are independently opted in and use the same protected account session', async () => {
  const enabled={...config,SITE_GOOGLE_SIGNIN_ENABLED:'true',SITE_APPLE_SIGNIN_ENABLED:'true'};
  const cfg=await worker.fetch(request('/account/config'),enabled);
  assert.deepEqual((await cfg.json()).providers,['google','apple']);
  const google=await worker.fetch(request('/account/config'),{...config,SITE_GOOGLE_SIGNIN_ENABLED:'true'});
  assert.deepEqual((await google.json()).providers,['google']);
  const page=await worker.fetch(request('/account?code=synthetic-oauth-code'),enabled);
  assert.equal(page.status,200);
  assert.equal(page.headers.get('referrer-policy'),'no-referrer');
  const html=await page.text();
  assert.match(html,/Sign in with Apple/);
  assert.match(html,/Sign in with Google/);
  assert.doesNotMatch(html,/synthetic-oauth-code/);
  assert.equal((await worker.fetch(request('/account?code=synthetic-oauth-code'),config)).status,404);
  for(const query of ['next=https://external.example','code=a&code=b','access_token=abc']) {
    assert.equal((await worker.fetch(request('/account?'+query),enabled)).status,404);
  }
  const js=await (await worker.fetch(request('/account.js'),enabled)).text();
  assert.doesNotThrow(()=>new Function(js));
  assert.match(js,/code_challenge_method/);
  assert.match(js,/grant_type=pkce/);
  assert.match(js,/\/account\/session/);
  assert.equal((await worker.fetch(request('/account/session'),enabled)).status,401);
  assert.equal((await worker.fetch(request('/api/account/checkout',{method:'POST'}),enabled)).status,503);
});

test('sign-in offers a reciprocal create-account link only when enrollment works', async () => {
  const allowed = {...config, SITE_PUBLIC_NAV_ENABLED:'true', SITE_ACCOUNT_REGISTRATION_ENABLED:'true'};
  const signIn = await worker.fetch(request('/account'), allowed);
  assert.equal(signIn.status, 200);
  assert.match(await signIn.text(), /href="\/create-account">Create account<\/a>/);
  const signUp = await worker.fetch(request('/create-account'), allowed);
  assert.equal(signUp.status, 200);
  assert.match(await signUp.text(), /href="\/sign-in"/);
  for (const env of [
    {...allowed, SITE_PUBLIC_NAV_ENABLED:'false'},
    {...allowed, SITE_ACCOUNT_REGISTRATION_ENABLED:'false'},
    {...allowed, SITE_ACCOUNT_ACCESS_ENABLED:'true'},
  ]) {
    const response = await worker.fetch(request('/account'), env);
    assert.doesNotMatch(await response.text(), /href="\/create-account"/);
  }
});

async function browserFixture(fetcher) {
  const {runInNewContext}=await import('node:vm');
  const response=await worker.fetch(request('/account.js'),config);
  const nodes=new Map(),events=new Map(),requests=[];
  const el=id=>{
    if(!nodes.has(id))nodes.set(id,{hidden:['account','social','google','apple'].includes(id),disabled:true,textContent:'',listeners:new Map(),
      addEventListener(type,fn){this.listeners.set(type,fn);}});
    return nodes.get(id);
  };
  const ctx={document:{getElementById:el},location:{href:origin+'/account',pathname:'/account',origin,assign(){throw Error('unexpected navigation');}},
    history:{replaceState(){}},URL,URLSearchParams,sessionStorage:{getItem(){return null;},removeItem(){}},
    window:{addEventListener(type,fn){events.set(type,fn);}},setTimeout:()=>1,clearTimeout(){},
    fetch:async(url,options)=>{requests.push({url,options});return fetcher(url,options);}};
  runInNewContext(await response.text(),ctx);
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  await flush();
  return {el,events,requests,flush};
}
const fixtureConfig=()=>new Response(JSON.stringify({url:config.SUPABASE_URL,key:config.SUPABASE_PUBLISHABLE_KEY}));
test('offline config failure retries once on reconnect without enabling payment',async()=>{
  let attempts=0;
  const ui=await browserFixture(async url=>{
    assert.equal(url,'/account/config');
    if(++attempts===1)throw Error('offline');
    return fixtureConfig();
  });
  assert.equal(ui.el('signin').disabled,true);
  assert.equal(ui.el('account').hidden,true);
  ui.events.get('online')?.();ui.events.get('online')?.();
  await ui.flush();
  assert.equal(attempts,2);
  assert.equal(ui.el('signin').disabled,false);
  assert.equal(ui.el('account').hidden,true);
  assert.ok(ui.requests.every(r=>r.options.cache==='no-store'));
});
test('disconnect invalidates pending identity response; reconnect requires new sign-in',async()=>{
  let release,verificationStarted=false;
  const identity=new Promise(resolve=>{release=resolve;});
  const ui=await browserFixture(async url=>{
    if(url==='/account/config')return fixtureConfig();
    if(url.endsWith('grant_type=password'))return new Response(JSON.stringify({access_token:'fixture.header.signature',expires_in:120}));
    if(url==='/account/session'){verificationStarted=true;return identity;}
    throw Error('unexpected request');
  });
  const form={elements:{email:{value:'fixture@example.invalid'},password:{value:'fixture-only'}}};
  const pending=ui.el('login').listeners.get('submit')({preventDefault(){},currentTarget:form});
  await ui.flush();assert.equal(verificationStarted,true);
  ui.events.get('offline')?.();ui.events.get('online')?.();await ui.flush();
  release(new Response(JSON.stringify({authenticated:true,role:'founder'})));
  await pending;
  assert.equal(ui.el('account').hidden,true);
  assert.equal(ui.el('role').textContent,'');
  assert.equal(ui.el('signin').disabled,false);
  assert.equal(ui.requests.some(r=>r.url.includes('/api/account/checkout')||r.url.includes('/api/account/portal')),false);
});
test('verified account is cleared on disconnect and never restored by reconnect alone',async()=>{
  const ui=await browserFixture(async url=>{
    if(url==='/account/config')return fixtureConfig();
    if(url.endsWith('grant_type=password'))return new Response(JSON.stringify({access_token:'fixture.header.signature',expires_in:120}));
    if(url==='/account/session')return new Response(JSON.stringify({authenticated:true,role:'customer'}));
    throw Error('unexpected request');
  });
  const form={elements:{email:{value:'fixture@example.invalid'},password:{value:'fixture-only'}}};
  await ui.el('login').listeners.get('submit')({preventDefault(){},currentTarget:form});
  assert.equal(ui.el('account').hidden,false);
  ui.events.get('offline')();assert.equal(ui.el('account').hidden,true);
  ui.events.get('online')();await ui.flush();
  assert.equal(ui.el('account').hidden,true);
  assert.equal(ui.el('role').textContent,'');
  assert.equal(ui.requests.filter(r=>r.url==='/account/session').length,1);
});
