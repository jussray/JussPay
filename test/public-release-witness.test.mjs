import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {BODY_HEADER, COMMIT_HEADER, attachPublicReleaseWitness} from '../site/public-release-witness.mjs';
import {cloudflareReader, publicRouteReader, verifyPublicReleaseWitness} from '../scripts/verify-public-release-witness.mjs';

const host = 'jusspay.jussco.company', service = 'jusspay-public', origin = 'https://' + host;
const versionId = '12345678-1234-5678-90ab-1234567890ab', commit = 'a'.repeat(40);
const rawBody = '<html>Reviewed public response</html>';
const bodySha256 = createHash('sha256').update(rawBody).digest('hex');
const expected = {schema: 'jusspay/public-worker-witness@v1', host, service, versionId, commit, bodySha256};
const provider = {host, service, pattern: host+'/*', active: [{id: versionId, traffic: 100, commit}]};
const publicRoute = {origin, commit, bodySha256, root: true, head: true, session: true, unknown: true};
const verify = overrides => verifyPublicReleaseWitness({expected, readProvider: async () => provider,
  readPublic: async () => publicRoute, ...overrides});
const accountId = '1'.repeat(32), zoneId = '2'.repeat(32);

test('witness preserves exact rendered bytes and replaces any asset-provided identity', async () => {
  const response = await attachPublicReleaseWitness(new Response(rawBody, {headers: {
    [BODY_HEADER]: 'untrusted', [COMMIT_HEADER]: 'untrusted', 'cache-control': 'no-store'
  }}), commit);
  assert.equal(await response.text(), rawBody);
  assert.equal(response.headers.get(BODY_HEADER), bodySha256);
  assert.equal(response.headers.get(COMMIT_HEADER), commit);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('missing/invalid build commit or failing response cannot assert identity', async () => {
  for (const [status, stamp] of [[200, undefined], [200, 'abbreviated'], [404, commit]]) {
    const response = await attachPublicReleaseWitness(new Response(rawBody, {status, headers: {
      [BODY_HEADER]: bodySha256, [COMMIT_HEADER]: commit
    }}), stamp);
    assert.equal(response.headers.has(BODY_HEADER), false);
    assert.equal(response.headers.has(COMMIT_HEADER), false);
    assert.equal(response.status, status);
    assert.equal(await response.text(), rawBody);
  }
});

test('require immutable expected witness and both provider + independent live readbacks', async () => {
  assert.deepEqual(await verify(), {ok: true, reason: null});
  assert.equal((await verify({expected: {...expected, commit: 'short'}})).reason, 'invalid_reviewed_witness');
  assert.equal((await verify({readProvider: async () => ({...provider, service: 'jusspay'})})).reason, 'provider_identity_before');
  assert.equal((await verify({readProvider: async () => ({...provider, active: [{id: versionId, commit, traffic: 90}]})})).reason, 'provider_identity_before');
  assert.equal((await verify({readPublic: async () => ({...publicRoute, bodySha256: null})})).reason, 'live_route_witness');
  assert.equal((await verify({readPublic: async () => ({...publicRoute, session: false})})).reason, 'live_route_witness');
  assert.equal((await verify({readPublic: async () => {throw Error('unavailable');}})).reason, 'witness_unavailable');
});

test('provider movement during the public probes blocks a proof', async () => {
  let reads = 0;
  assert.equal((await verify({readProvider: async () => ++reads === 1 ? provider : {...provider, active: []}})).reason,
    'provider_identity_after');
});

const mockProvider = (changed = {}) => cloudflareReader({accountId, zoneId, token: 'fixture-read-only',
  fetchImpl: async (url, options) => {
    assert.equal(url.origin, 'https://api.cloudflare.com');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    let result;
    if (url.pathname.endsWith('/zones/' + zoneId)) result = changed.zone ?? {name: 'jussco.company', status: 'active', account: {id: accountId}};
    else if (url.pathname.endsWith('/workers/routes')) result = changed.routes ?? [
      {pattern: host+'/*', script: service}, {pattern: host+'/checkout*', script: 'jusspay'}
    ];
    else if (url.pathname.endsWith('/'+service+'/deployments')) result = {deployments: [{versions: changed.active ?? [{version_id: versionId, percentage: 100}]}]};
    else if (url.pathname.endsWith('/'+service+'/versions/'+versionId)) result = changed.version ?? {id: versionId,
      resources: {bindings: [{name: 'PUBLIC_RELEASE_SHA', type: 'plain_text', text: commit}]}};
    else assert.fail('unexpected provider query');
    return Response.json({success: true, result});
  }});

test('provider reader rejects alternate root routes, wrong zone ownership and missing stamps', async () => {
  assert.deepEqual(await mockProvider()(), provider);
  assert.equal(await mockProvider({routes: [{pattern: host+'/*', script: service}, {pattern: host+'/', script: 'jusspay'}]})(), null);
  assert.equal(await mockProvider({zone: {name: 'jussco.company', status: 'active', account: {id: zoneId}}})(), null);
  assert.equal(await mockProvider({active: [{version_id: versionId, percentage: 99}]})(), null);
  assert.equal(await mockProvider({version: {id: versionId, resources: {bindings: []}}})(), null);
});

const mockPublic = (changed = {}) => publicRouteReader({fetchImpl: async (url, options) => {
  assert.equal(url.origin, origin);
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.authorization, undefined);
  let response;
  const headers = {'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    'content-type': 'text/html; charset=utf-8', [COMMIT_HEADER]: commit, [BODY_HEADER]: bodySha256};
  if (url.pathname === '/') {
    const body = options.method === 'HEAD' ? null : rawBody + (changed.edgeDecoration ?? '');
    response = new Response(body, {headers});
  } else if (url.pathname === '/account/session') {
    response = Response.json({error: 'authentication_required'}, {status: 401});
  } else {
    response = new Response('Not Found', {status: 404, headers});
  }
  Object.defineProperty(response, 'url', {value: changed.url ?? url.href});
  return response;
}});

test('public probes verify witness and route semantics without hashing variable edge bytes', async () => {
  assert.deepEqual(await mockPublic({edgeDecoration: '<!-- changing edge data -->'})(), publicRoute);
  await assert.rejects(mockPublic({url: 'https://elsewhere.example/'}), /unexpected public destination/);
});

test('over-limit response remains intact but cannot assert a digest', async () => {
  const body = new Uint8Array(4 * 1024 * 1024 + 1).fill(42);
  const response = await attachPublicReleaseWitness(new Response(body), commit);
  assert.equal(response.headers.has(BODY_HEADER), false);
  assert.equal(response.headers.has(COMMIT_HEADER), false);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), body);
});
