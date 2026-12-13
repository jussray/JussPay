import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateDomains } from '../scripts/verify-worker-domain-isolation.mjs';
const production = { hostname: 'jusspay.jussco.company', service: 'jusspay', environment: 'production' };
const observedSandbox = { hostname: 'www.jusspay.jussco.company', service: 'jusspay-jbh-sandbox' };
test('rejects observed public sandbox custom domain', () => {
  const r = evaluateDomains([production, observedSandbox]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.violations.map(x => x.code), ['PUBLIC_SANDBOX_DOMAIN']);
});
test('accepts complete inventory with canonical production binding and no sandbox domain', () => {
  assert.equal(evaluateDomains([production]).ok, true);
});
test('rejects missing production binding', () => {
  assert.equal(evaluateDomains([]).ok, false);
});
test('rejects wrong production binding', () => {
  assert.equal(evaluateDomains([{...production, service:'other'}]).ok, false);
});
test('rejects malformed data rather than falsely passing', () => {
  assert.throws(() => evaluateDomains([production, null]));
  assert.throws(() => evaluateDomains({}));
});
test('rejects unexpected www destination and case variants of sandbox service', () => {
  assert.equal(evaluateDomains([production,{hostname:'WWW.JUSSPAY.JUSSCO.COMPANY',service:'other'}]).ok,false);
  assert.equal(evaluateDomains([production,{hostname:'other.example',service:'JUSSPAY-JBH-SANDBOX'}]).ok,false);
});

const { evaluateProviderResponse } = await import('../scripts/verify-worker-domain-isolation.mjs');
test('fails closed on incomplete provider pagination or unsuccessful response', () => {
  assert.throws(() => evaluateProviderResponse({success:true,result:[production],result_info:{total_count:2}}));
  assert.throws(() => evaluateProviderResponse({success:false,result:[production],result_info:{total_count:1}}));
  assert.equal(evaluateProviderResponse({success:true,result:[production],result_info:{total_count:1}}).ok,true);
});
test('rejects duplicate hostname evidence', () => {
  assert.throws(() => evaluateDomains([production,production]));
});

test('rejects canonical binding to a same-named nonproduction service', () => {
  assert.equal(evaluateDomains([{...production, environment:'staging'}]).ok, false);
});
test('rejects canonical binding without environment evidence', () => {
  assert.equal(evaluateDomains([{hostname:production.hostname, service:production.service}]).ok, false);
});
test('requires production environment for a public www alias when present', () => {
  const alias = {...production, hostname:'www.jusspay.jussco.company'};
  assert.equal(evaluateDomains([production, alias]).ok, true);
  assert.equal(evaluateDomains([production, {...alias, environment:'preview'}]).ok, false);
});

test('filtered provider export cannot establish account-wide isolation', async () => {
  const { auditDomainIsolation } = await import('../scripts/verify-worker-domain-isolation.mjs');
  const filtered = { success: true, result: [production], result_info: { total_count: 1 } };
  const report = await auditDomainIsolation({ exported: filtered });
  assert.equal(report.ok, false);
  assert.equal(report.inventoryScopeVerified, false);
  assert.deepEqual(report.violations, []);
});

test('authoritative check uses only the all-domains Cloudflare endpoint', async () => {
  const { auditDomainIsolation } = await import('../scripts/verify-worker-domain-isolation.mjs');
  const accountId = '0123456789abcdef0123456789abcdef';
  let calls = 0;
  const r = await auditDomainIsolation({ accountId, token: 'fixture-read-token',
    fetchProvider: async (url, options) => {
      calls += 1;
      assert.equal(url, 'https://api.cloudflare.com/client/v4/accounts/' + accountId + '/workers/domains');
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      return Response.json({ success: true, result: [production, observedSandbox], result_info: { total_count: 2 } });
    },
  });
  assert.equal(calls, 1);
  assert.equal(r.ok, false);
  assert.equal(r.inventoryScopeVerified, true);
  assert.deepEqual(r.violations.map(v => v.code), ['PUBLIC_SANDBOX_DOMAIN']);
});

test('read-only provider audit fails closed on a failed or incomplete inventory', async () => {
  const { auditDomainIsolation } = await import('../scripts/verify-worker-domain-isolation.mjs');
  const credentials = { accountId: '0123456789abcdef0123456789abcdef', token: 'fixture-read-token' };
  await assert.rejects(auditDomainIsolation({ ...credentials,
    fetchProvider: async () => new Response('not printed', { status: 403 }),
  }), /HTTP 403/);
  await assert.rejects(auditDomainIsolation({ ...credentials,
    fetchProvider: async () => Response.json({ success: true, result: [production], result_info: { total_count: 2 } }),
  }), /incomplete/);
});

test('complete account-wide read can pass without an unnecessary www custom domain', async () => {
  const { auditDomainIsolation } = await import('../scripts/verify-worker-domain-isolation.mjs');
  const report = await auditDomainIsolation({ accountId: '0123456789abcdef0123456789abcdef',
    token: 'fixture-read-token',
    fetchProvider: async () => Response.json({ success: true, result: [production], result_info: { total_count: 1 } }),
  });
  assert.equal(report.ok, true);
  assert.equal(report.inventoryScopeVerified, true);
});

test('rejects whitespace-padded sandbox service', () => {
  assert.throws(() => evaluateDomains([production,{hostname:'other.example',service:' jusspay-jbh-sandbox '}]), /Malformed domain row/);
});
test('rejects whitespace-padded www hostname with incorrect service', () => {
  assert.throws(() => evaluateDomains([production,{hostname:' www.jusspay.jussco.company ',service:'other'}]), /Malformed domain row/);
});

test('rejects malformed hostnames instead of silently missing public alias evidence', () => {
  for (const hostname of ['www.jusspay.jussco.company..', 'www..jusspay.jussco.company',
    'bad host.example', '-bad.example', 'bad-.example', 'a'.repeat(64) + '.example', '.']) {
    assert.throws(() => evaluateDomains([production, { hostname, service: 'other' }]), /Malformed domain row/);
  }
});
test('normalizes valid uppercase DNS and one trailing dot', () => {
  assert.equal(evaluateDomains([{ ...production, hostname: 'JUSSPAY.JUSSCO.COMPANY.' }]).ok, true);
});
