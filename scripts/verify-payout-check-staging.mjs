// Anonymous QA only. No credentials, real data, or payment routes.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { COMMIT_HEADER, isCommit } from '../site/public-release-witness.mjs';

const assetDigest = file => hash(readFileSync(new URL('../site/public/' + file, import.meta.url)));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const stagingHost = /^jusspay-public-qa\.[a-z0-9-]+\.workers\.dev$/;

export async function verifyPayoutStaging(origin, sha, fetcher = fetch) {
  const fail = reason => ({ok:false, reason});
  // Admit only the bare QA origin verbatim, before URL normalization.
  if (typeof origin !== 'string' || !origin.startsWith('https://'))
    return fail('invalid_staging_origin');
  const host = origin.slice('https://'.length).replace(/\/$/, '');
  if (!stagingHost.test(host) || ![host, host + '/'].includes(origin.slice('https://'.length)))
    return fail('invalid_staging_origin');
  const url = new URL('https://' + host + '/');
  if (!isCommit(sha)) return fail('invalid_commit');
  try {
    const read = (path, method='GET') => fetcher(new URL(path, url), {
      method, redirect:'error', signal:AbortSignal.timeout(8000)
    });
    const witness = async () => {
      const r = await read('/');
      const proved = r.status === 200 && r.headers.get(COMMIT_HEADER) === sha;
      await r.body?.cancel();
      return proved;
    };
    if (!await witness()) return fail('commit_mismatch');
    for (const [path,file,type] of [
      ['/payout-check','payout-check-screen.data',/^text\/html\b/],
      ['/payout-check.js','payout-check.mjs',/^(?:application|text)\/javascript\b/]
    ]) {
      const r = await read(path);
      if (r.status !== 200 || !type.test(r.headers.get('content-type') ?? '') ||
          r.headers.get('cache-control') !== 'no-store' ||
          !/\bnoindex\b/.test(r.headers.get('x-robots-tag') ?? ''))
        return fail('asset_http_contract');
      if (path === '/payout-check' &&
          !/(?:^|;)\s*connect-src 'none'\s*(?:;|$)/.test(r.headers.get('content-security-policy') ?? ''))
        return fail('calculator_can_connect');
      if (hash(Buffer.from(await r.arrayBuffer())) !== assetDigest(file))
        return fail('staged_asset_differs');
    }
    const head = await read('/payout-check','HEAD');
    if (head.status !== 200 || (await head.arrayBuffer()).byteLength !== 0)
      return fail('head_contract');
    if ((await read('/payout-check','POST')).status !== 405) return fail('post_not_denied');
    if (!await witness()) return fail('commit_moved');
    return {ok:true, sha};
  } catch {return fail('staging_probe_failed');}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await verifyPayoutStaging(process.env.JUSSPAY_PUBLIC_PREVIEW_URL,
    process.env.JUSSPAY_EXPECTED_PREVIEW_SHA);
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}
