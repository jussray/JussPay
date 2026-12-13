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

test('keyboard focus follows the verified account, sign-out and session expiry', async () => {
  const {runInNewContext} = await import('node:vm');
  const page = await worker.fetch(request('/account'), config);
  const html = await page.text();
  const js = await (await worker.fetch(request('/account.js'), config)).text();
  const observed = [];
  async function exercise(end) {
    const elements = new Map(), timers = [];
    const el = id => {
      if (!elements.has(id)) elements.set(id,{hidden:false, disabled:false, textContent:'',
        addEventListener(type,fn){this[type]=fn;},focus(){observed.push(id);}});
      return elements.get(id);
    };
    el('account').hidden=true;
    const json = data => new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
    runInNewContext(js,{document:{getElementById:el},URL,location:new URL(origin+'/account'),
      fetch:async path => {
        if(path==='/account/config')return json({url:config.SUPABASE_URL,key:config.SUPABASE_PUBLISHABLE_KEY});
        if(path===config.SUPABASE_URL+'/auth/v1/token?grant_type=password')
          return json({access_token:'synthetic.fixture.token',expires_in:300});
        if(path==='/account/session')return json({authenticated:true,role:'customer'});
        if(path===config.SUPABASE_URL+'/auth/v1/logout?scope=local')return new Response(null,{status:204});
        throw Error('Unexpected fixture request');
      },
      setTimeout:cb=>(timers.push(cb),timers.length),clearTimeout:()=>{},});
    await new Promise(setImmediate);
    const form={elements:{email:{value:'reader@example.test'},password:{value:'synthetic fixture'}}};
    await el('login').submit({preventDefault(){},currentTarget:form});
    assert.equal(el('account').hidden,false);
    assert.equal(el('role').textContent,'Verified customer');
    assert.equal(el('auth').hidden,true);
    assert.equal(form.elements.password.value,'');
    if(end==='logout')await el('logout').click();
    else timers[0]();
    assert.equal(el('account').hidden,true);
    assert.equal(el('auth').hidden,false);
  }
  await exercise('logout');
  await exercise('expired');
  assert.deepEqual(observed,['accountHeading','signinHeading','accountHeading','signinHeading']);
  assert.match(html,/<h2 id="accountHeading" tabindex="-1">Verified account<\/h2>/);
  assert.match(html,/<h2 id="signinHeading" tabindex="-1">Sign in<\/h2>/);
});
