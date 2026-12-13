import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/verify.yml', import.meta.url), 'utf8');

test('only superseded nonproduction runs share a cancellation group', () => {
  assert.ok(workflow.includes("  group: ${{ github.workflow }}-${{ (github.ref == 'refs/heads/main' || github.ref == 'refs/heads/Production' || github.ref == 'refs/heads/Deployed' || startsWith(github.ref, 'refs/heads/release')) && github.run_id || github.ref }}"));
  assert.ok(workflow.includes("  cancel-in-progress: ${{ github.ref != 'refs/heads/main' && github.ref != 'refs/heads/Production' && github.ref != 'refs/heads/Deployed' && !startsWith(github.ref, 'refs/heads/release') }}"));
  assert.ok(workflow.includes('github.run_id'), 'main and release executions must retain distinct groups');
  assert.ok(workflow.includes('github.ref'), 'feature and PR executions must be grouped by ref');
});

test('the exact-head verification gates remain enabled after concurrency changes', () => {
  assert.match(workflow, /(?:^|\n)on:\n  push:\n  pull_request:\n/);
  assert.ok(workflow.includes('permissions:\n  contents: read'));
  assert.ok(workflow.includes('run: php -l integrations/woocommerce/jusspay-gateway.php'));
  assert.ok(workflow.includes('- run: npm run check'));
  assert.ok(workflow.includes('- run: npm test'));
});
