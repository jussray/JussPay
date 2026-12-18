import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
const wf=readFileSync(new URL('../.github/workflows/jusspay-public-version.yml', import.meta.url),'utf8');

test('public version preparation is manual and founder-bound to exact live main',()=>{
  assert.match(wf,/^on:\n  workflow_dispatch:/m);
  assert.doesNotMatch(wf,/^  (?:push|pull_request|schedule|workflow_run):/m);
  assert.match(wf,/github\.ref == 'refs\/heads\/main'/);
  assert.match(wf,/github\.actor == 'jussray' && github\.triggering_actor == 'jussray'/);
  assert.match(wf,/"\$EXPECTED_SHA" == "\$GITHUB_SHA"/);
  assert.match(wf,/git ls-remote origin refs\/heads\/main/);
  assert.match(wf,/\[\[ "\$current" == "\$EXPECTED_SHA" \]\]/);
  assert.match(wf,/persist-credentials: false/);
  assert.match(wf,/name: jusspay-public-version-preparation\n      deployment: false/);
});

test('public upload can never promote traffic, repoint routes, or use the core Worker',()=>{
  const credential=wf.indexOf('secrets.JUSSPAY_PUBLIC_VERSION_UPLOAD_TOKEN');
  const guard=wf.indexOf('Require exact current main before upload');
  const upload=wf.indexOf('wrangler" versions upload');
  assert.ok(wf.indexOf('deploy --dry-run') < guard && guard < credential && credential < upload);
  const commands=wf.split('\n').filter(line=>/wrangler" (?:deploy|versions)/.test(line));
  assert.equal(commands.length,2);
  assert.match(commands[0],/wrangler" deploy --dry-run .*--name jusspay-public /);
  assert.match(commands[1],/wrangler" versions upload .*--name jusspay-public$/);
  assert.match(wf,/config\.vars = \{PUBLIC_RELEASE_SHA: process\.env\.EXPECTED_SHA\}/);
  assert.match(wf,/assert\.equal\(service, 'jusspay-public'\)/);
  assert.doesNotMatch(wf,/PAYMENTS_ENABLED|STRIPE_LIVE|versions deploy|routes:/);
  assert.match(wf,/trafficPromotionRequested:false/);
});
