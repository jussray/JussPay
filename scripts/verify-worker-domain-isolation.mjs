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
        !row.hostname.trim() || !row.service.trim()) throw new TypeError('Malformed domain row');
    const hostname = row.hostname.toLowerCase().replace(/\.$/, '');
    const service = row.service.toLowerCase();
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/verify-worker-domain-isolation.mjs provider-response.json');
    const report = evaluateProviderResponse(JSON.parse(await readFile(process.argv[2], 'utf8')));
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.ok ? 0 : 1;
  } catch (error) {
    console.error(JSON.stringify({ok:false, scope:'worker-custom-domain-isolation', error:error.message}));
    process.exitCode = 2;
  }
}
