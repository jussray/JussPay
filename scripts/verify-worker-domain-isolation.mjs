import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const canonical = 'jusspay.jussco.company';
const www = `www.${canonical}`;
const production = 'jusspay';
const sandbox = 'jusspay-jbh-sandbox';

// Evaluate a complete, authenticated provider inventory. Do not infer live
// customer journeys, checkout approval or deployment identity from this result.
export function evaluateDomains(domains) {
  if (!Array.isArray(domains)) throw new TypeError('Expected domain array');
  const violations = [];
  const seen = new Set();
  let canonicalCount = 0;
  for (const row of domains) {
    if (!row || typeof row.hostname !== 'string' || typeof row.service !== 'string' ||
        !row.hostname.trim() || !row.service.trim() ||
        row.hostname !== row.hostname.trim() || row.service !== row.service.trim()) {
      throw new TypeError('Malformed domain row');
    }
    const hostname = row.hostname.toLowerCase().replace(/\.$/, '');
    const service = row.service.toLowerCase();
    if (hostname.length > 253 || !hostname.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))) {
      throw new TypeError('Malformed domain row');
    }
    if (seen.has(hostname)) throw new TypeError('Duplicate domain hostname');
    seen.add(hostname);
    if (hostname === canonical) canonicalCount++;
    if (service === sandbox) {
      violations.push({code:'PUBLIC_SANDBOX_DOMAIN', hostname, service});
    } else if (hostname === canonical || hostname === www) {
      if (service !== production) {
        violations.push({code:'WRONG_PUBLIC_SERVICE', hostname, service});
      } else if (row.environment !== 'production') {
        violations.push({code:'WRONG_PUBLIC_ENVIRONMENT', hostname, service});
      }
    }
  }
  if (canonicalCount !== 1) violations.push({code:'MISSING_CANONICAL_DOMAIN', hostname:canonical});
  return {ok:violations.length === 0, scope:'worker-custom-domain-isolation', violations};
}

export function evaluateProviderResponse(body) {
  if (body?.success !== true || !Array.isArray(body.result) ||
      !Number.isSafeInteger(body.result_info?.total_count) ||
      body.result_info.total_count !== body.result.length) {
    throw new Error('Provider inventory is unsuccessful, incomplete or missing total count');
  }
  return evaluateDomains(body.result);
}

// A provider export cannot prove whether query filters were used, even when
// its result count matches total_count. Only this unfiltered read can attest
// account-wide scope; neither mode proves live routes or checkout.
export async function auditDomainIsolation({ exported, accountId, token, fetchProvider = fetch }) {
  if (exported !== undefined) {
    const report = evaluateProviderResponse(exported);
    return { ...report, ok: false, inventoryScopeVerified: false, source: 'offline-export' };
  }
  if (!/^[a-f0-9]{32}$/.test(accountId ?? '') ||
      !/^[A-Za-z0-9._~+/-]+=*$/.test(token ?? '')) {
    throw new Error('Valid Cloudflare account ID and Worker Domains read token are required');
  }
  let response;
  try {
    response = await fetchProvider('https://api.cloudflare.com/client/v4/accounts/' + accountId + '/workers/domains', {
      method: 'GET',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error('Cloudflare Worker Domains read did not complete');
  }
  if (!response.ok) throw new Error('Cloudflare Worker Domains read failed (HTTP ' + response.status + ')');
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error('Cloudflare Worker Domains response is not valid JSON');
  }
  return { ...evaluateProviderResponse(body), inventoryScopeVerified: true, source: 'unfiltered-provider-read' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/verify-worker-domain-isolation.mjs --provider | provider-response.json (diagnostic only)');
    const input = process.argv[2];
    let options;
    if (input === '--provider') {
      options = { accountId: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_WORKER_DOMAINS_READ_TOKEN };
    } else {
      try {
        options = { exported: JSON.parse(await readFile(input, 'utf8')) };
      } catch {
        throw new Error('Could not read a valid provider export');
      }
    }
    const report = await auditDomainIsolation(options);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.ok ? 0 : report.inventoryScopeVerified || report.violations.length ? 1 : 2;
  } catch (error) {
    console.error(JSON.stringify({ok:false, scope:'worker-custom-domain-isolation', error:error.message}));
    process.exitCode = 2;
  }
}
