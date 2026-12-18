import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../../.github/workflows/jusspay-public-staging.yml',import.meta.url),'utf8');
const between=(name,next)=>source.split('      - name: '+name)[1]?.split('      - name: '+next)[0]??'';

test('staging deploy requires manual exact-main checks and a separate protected environment',()=>{
  assert.match(source,/^on:\n  workflow_dispatch:\n    inputs:\n      expected_sha:/m);
  assert.doesNotMatch(source,/^  (push|pull_request|workflow_run|schedule):/m);
  assert.equal(source.match(/if: github.ref == 'refs\/heads\/main'/g)?.length,2);
  assert.match(source,/"\$EXPECTED_SHA" == "\$GITHUB_SHA"/);
  assert.match(source,/^    needs: verify$/m);
  assert.match(source,/^    environment: jusspay-staging$/m);
  assert.doesNotMatch(source,/git ls-remote/);
  const read=between('Verify the live main SHA with GitHub read access','Deploy only the anonymous QA Worker');
  assert.match(read,/GH_TOKEN:.*github\.token/);
  assert.match(read,/node scripts\/verify-staging-main\.mjs/);
  assert.doesNotMatch(read,/CLOUDFLARE_API_TOKEN|JUSSPAY_STAGING_DEPLOY_TOKEN/);
});
test('build and parity steps have no cloud token; only staging deployment uses it',()=>{
  const build=between('Validate and bundle the anonymous QA Worker without credentials','Deploy only the anonymous QA Worker');
  const deploy=between('Deploy only the anonymous QA Worker','Check anonymous staging parity without credentials');
  const parity=source.split('      - name: Check anonymous staging parity without credentials')[1]??'';
  assert.match(build,/wrangler@4\.171\.0/);
  assert.match(build,/deploy --dry-run --config site\/wrangler\.staging\.jsonc --name jusspay-public-qa/);
  assert.deepEqual(source.match(/secrets\.[A-Z0-9_]+/g),['secrets.JUSSPAY_STAGING_DEPLOY_TOKEN']);
  assert.match(deploy,/deploy --config site\/wrangler\.staging\.jsonc --name jusspay-public-qa/);
  assert.match(deploy,/urls\.includes\(expected\)/);
  assert.match(parity,/node scripts\/verify-public-http-parity\.mjs/);
  assert.doesNotMatch(build+parity,/CLOUDFLARE_API_TOKEN|secrets\.|--preview-sign-in/);
});

test('protected staging stamps and reads the same immutable commit',()=>{
  const deploy=between('Deploy only the anonymous QA Worker','Check anonymous staging parity without credentials');
  assert.match(deploy,/--var "PUBLIC_RELEASE_SHA:\$GITHUB_SHA"/);
  const parity=source.split('      - name: Check anonymous staging parity without credentials')[1];
  assert.match(parity,/JUSSPAY_EXPECTED_PREVIEW_SHA: \$\{\{ github\.sha \}\}/);
});
