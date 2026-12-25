import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const workflow=readFileSync(new URL('../.github/workflows/verify.yml',import.meta.url),'utf8');
test('Verify JussPay budgets the pinned precheckout security build without weakening exact source verification',()=>{
  assert.match(workflow,/^on:\n  push:\n  pull_request:/m);
  assert.match(workflow,/^permissions:\n  contents: read$/m);
  assert.equal(workflow.match(/^    timeout-minutes: \d+$/gm)?.length,1);
  assert.match(workflow,/^  verify:\n    runs-on: ubuntu-latest\n(?:    #[^\n]*\n)*    timeout-minutes: 15$/m);
  assert.doesNotMatch(workflow,/continue-on-error|if:\s*.*always\(/);
  const required=[
    'uses: jussray/founder-control-room/.github/actions/refresh-git-security@0a739664e85443fb79cfe58202e2eea6ce01d7ff',
    'uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
    'uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020',
    'run: php -l integrations/woocommerce/jusspay-gateway.php',
    'run: php test/woocommerce-order-reconcile.php',
    'run: npm run check',
    'run: npm test',
    'npx --yes wrangler@4.171.0 deploy --dry-run --config wrangler.woocommerce-sandbox.jsonc'
  ];
  let prior=-1;
  for(const step of required){
    const at=workflow.indexOf(step);
    assert.ok(at>prior,step);
    assert.equal(at,workflow.lastIndexOf(step),step);
    prior=at;
  }
});
