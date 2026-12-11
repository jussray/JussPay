import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {BODY_HEADER, COMMIT_HEADER, isBodyDigest, isCommit} from '../site/public-release-witness.mjs';

const HOST = 'jusspay.jussco.company';
const ZONE = 'jussco.company';
const ORIGIN = 'https://' + HOST;
const SERVICE = 'jusspay-public';
const isVersion = value => typeof value === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const isAccountOrZone = value => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
const escapePath = encodeURIComponent;
const timeout = () => AbortSignal.timeout(9000);

function approved(expected) {
  return expected?.schema === 'jusspay/public-worker-witness@v1' && expected.host === HOST &&
    expected.service === SERVICE && isVersion(expected.versionId) &&
    isCommit(expected.commit) && isBodyDigest(expected.bodySha256);
}

// A provider receipt is independent of the public response. Recheck after the
// public probes to reject a route, version, or traffic change during verification.
export async function verifyPublicReleaseWitness({expected, readProvider, readPublic} = {}) {
  if (!approved(expected)) return {ok: false, reason: 'invalid_reviewed_witness'};
  const matching = p => p?.host === HOST && p?.service === SERVICE &&
    p?.pattern === HOST + '/*' && p.active?.length === 1 &&
    p.active[0]?.id === expected.versionId && p.active[0]?.traffic === 100 &&
    p.active[0]?.commit === expected.commit;
  try {
    if (!matching(await readProvider())) return {ok: false, reason: 'provider_identity_before'};
    const p = await readPublic();
    if (p?.origin !== ORIGIN || p.commit !== expected.commit || p.bodySha256 !== expected.bodySha256 ||
        p.root !== true || p.head !== true || p.session !== true || p.unknown !== true)
      return {ok: false, reason: 'live_route_witness'};
    if (!matching(await readProvider())) return {ok: false, reason: 'provider_identity_after'};
    return {ok: true, reason: null};
  } catch {
    return {ok: false, reason: 'witness_unavailable'};
  }
}

export function cloudflareReader({accountId, zoneId, token, fetchImpl = fetch} = {}) {
  if (!isAccountOrZone(accountId) || !isAccountOrZone(zoneId) ||
      typeof token !== 'string' || !token.length || /\s/.test(token)) throw Error('Cloudflare read configuration required');
  return async () => {
    const api = async path => {
      const res = await fetchImpl(new URL('/client/v4' + path, 'https://api.cloudflare.com'), {
        method: 'GET', redirect: 'error', signal: timeout(), headers: {authorization: 'Bearer ' + token}
      });
      if (!res.ok) throw Error('provider read failed');
      const json = await res.json();
      if (json?.success !== true) throw Error('provider read not confirmed');
      return json.result;
    };
    const zonePath = '/zones/' + escapePath(zoneId);
    const accountPath = '/accounts/' + escapePath(accountId);
    const scriptPath = accountPath + '/workers/scripts/' + SERVICE;
    const zone = await api(zonePath);
    if (zone?.name !== ZONE || zone.status !== 'active' || zone.account?.id !== accountId) return null;
    const rows = await api(zonePath + '/workers/routes');
    if (!Array.isArray(rows) || rows.some(r => typeof r?.pattern !== 'string')) return null;
    const target = HOST + '/*';
    const matches = rows.filter(r => r.pattern.toLowerCase() === target);
    const aliases = new Set([HOST, HOST+'/', HOST+'*', 'https://'+HOST, 'https://'+HOST+'/', 'https://'+target]);
    if (matches.length !== 1 || matches[0].script !== SERVICE ||
        rows.some(r => aliases.has(r.pattern.toLowerCase()))) return null;
    const deployments = await api(scriptPath + '/deployments');
    // Current Cloudflare API returns latest first. Split/missing traffic fails.
    const active = deployments?.deployments?.[0]?.versions;
    if (!Array.isArray(active) || active.length !== 1 || active[0].percentage !== 100 ||
        !isVersion(active[0].version_id)) return null;
    const version = await api(scriptPath + '/versions/' + escapePath(active[0].version_id));
    const bindings = version?.resources?.bindings?.filter(x => x?.name === 'PUBLIC_RELEASE_SHA');
    if (version?.id !== active[0].version_id || bindings?.length !== 1 ||
        bindings[0].type !== 'plain_text' || !isCommit(bindings[0].text)) return null;
    return {host: HOST, service: SERVICE, pattern: target,
      active: [{id: active[0].version_id, traffic: active[0].percentage, commit: bindings[0].text}]};
  };
}

export function publicRouteReader({fetchImpl = fetch} = {}) {
  return async () => {
    const request = async (path, method) => {
      const url = new URL(path, ORIGIN);
      const r = await fetchImpl(url, {method, redirect: 'error', signal: timeout(),
        headers: {'cache-control': 'no-store'}});
      if (r.redirected || r.url !== url.href) throw Error('unexpected public destination');
      return r;
    };
    const root = await request('/', 'GET');
    const head = await request('/', 'HEAD');
    const session = await request('/account/session', 'GET');
    const unknown = await request('/__jusspay_preview_probe_not_found__', 'GET');
    const safe = r => r.headers.get('cache-control') === 'no-store' &&
      r.headers.get('x-content-type-options') === 'nosniff';
    const html = r => r.status === 200 && safe(r) && r.headers.get('content-type')?.startsWith('text/html') === true;
    const body = await session.json();
    const reader = root.body?.getReader();
    const first = await reader?.read();
    if (reader) void reader.cancel().catch(() => {});
    return {origin: ORIGIN, commit: root.headers.get(COMMIT_HEADER), bodySha256: root.headers.get(BODY_HEADER),
      root: html(root) && first?.value?.length > 0,
      head: html(head) && (await head.text()) === '',
      session: session.status === 401 && body?.error === 'authentication_required',
      unknown: unknown.status === 404 && safe(unknown)};
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const expected = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    const readProvider = cloudflareReader({accountId: process.env.CF_ACCOUNT_ID,
      zoneId: process.env.CF_ZONE_ID, token: process.env.CF_READ_TOKEN});
    const result = await verifyPublicReleaseWitness({expected, readProvider, readPublic: publicRouteReader()});
    if (!result.ok) { console.error('Public witness blocked: ' + result.reason); process.exitCode = 1; }
    else console.log('Read-only public release witness verified; this is not release approval.');
  } catch {
    console.error('Public witness blocked: reviewed receipt or provider read configuration unavailable');
    process.exitCode = 1;
  }
}
