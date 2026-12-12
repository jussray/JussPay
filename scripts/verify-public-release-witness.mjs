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

const ROOT_PATH = '/';
const SESSION_PATH = '/account/session';
const NOT_FOUND_PATH = '/__jusspay_preview_probe_not_found__';
const PROBE_PATHS = [ROOT_PATH, SESSION_PATH, NOT_FOUND_PATH];
const PROVIDER_JSON_LIMIT = 2 * 1024 * 1024;
const SESSION_JSON_LIMIT = 16 * 1024;

// Be conservative about alternate routing: an unclassified rule is not
// evidence of ownership. Host matching is case-insensitive for new routes;
// for legacy routes, treating case variants as possible overlap is safer.
function mayCoverProbe(pattern) {
  const route = /^(?:(https?):\/\/)?(\*?[a-z0-9.-]+)(\/[^?#\s]*)?$/i.exec(pattern);
  if (!route) return true;
  const [, scheme, hostPattern, routePath = '/'] = route;
  if (scheme?.toLowerCase() === 'http') return false;
  const host = hostPattern.toLowerCase();
  // With no scheme and the identical /* path, the exact-host route is
  // strictly more specific than the zone-wide wildcard alias. Do not
  // generalize this exception to wildcard hosts with narrower paths.
  if (!scheme && host === '*.' + ZONE && routePath === '/*') return false;
  if (host.startsWith('*') ? !HOST.endsWith(host.slice(1)) : HOST !== host) return false;
  // Fail on ambiguous syntax for this host instead of assuming that
  // Cloudflare normalization behaves exactly like a local URL parser.
  const prefix = routePath.endsWith('*') ? routePath.slice(0, -1) : routePath;
  if (prefix.includes('//') || prefix.includes('\\') || /[%*]/.test(prefix) || /\/\.{1,2}(?:\/|$)/.test(prefix)) return true;
  return routePath.endsWith('*') ? PROBE_PATHS.some(path => path.startsWith(prefix)) :
    PROBE_PATHS.includes(prefix);
}

async function readBoundedJson(response, limit) {
  if (!response.body) throw Error('JSON body missing');
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw Error('JSON byte limit exceeded');
      chunks.push(value);
    }
    const all = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(all));
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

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
      const json = await readBoundedJson(res, PROVIDER_JSON_LIMIT);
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
    if (matches.length !== 1 || matches[0].script !== SERVICE ||
        rows.some(r => r !== matches[0] && r.script !== SERVICE && mayCoverProbe(r.pattern))) return null;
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
    const root = await request(ROOT_PATH, 'GET');
    const head = await request(ROOT_PATH, 'HEAD');
    const session = await request(SESSION_PATH, 'GET');
    const unknown = await request(NOT_FOUND_PATH, 'GET');
    const safe = r => r.headers.get('cache-control') === 'no-store' &&
      r.headers.get('x-content-type-options') === 'nosniff';
    const html = r => r.status === 200 && safe(r) && r.headers.get('content-type')?.startsWith('text/html') === true;
    // HEAD must be bodyless and the missing-route probe needs only headers.
    const headBodyless = head.body === null;
    if (!headBodyless) void head.body.cancel().catch(() => {});
    if (unknown.body) void unknown.body.cancel().catch(() => {});
    const reader = root.body?.getReader();
    let first;
    try { first = await reader?.read(); } finally {
      if (reader) { void reader.cancel().catch(() => {}); reader.releaseLock(); }
    }
    const body = await readBoundedJson(session, SESSION_JSON_LIMIT);
    return {origin: ORIGIN, commit: root.headers.get(COMMIT_HEADER), bodySha256: root.headers.get(BODY_HEADER),
      root: html(root) && first?.value?.length > 0,
      head: html(head) && headBodyless,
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
