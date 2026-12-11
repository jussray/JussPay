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
