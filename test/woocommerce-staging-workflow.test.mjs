import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../.github/workflows/jusspay-woocommerce-staging.yml',import.meta.url),'utf8');

test('Woo staging deploy is manual, exact-main and independently credentialed',()=>{
  assert.match(source,/workflow_dispatch:/);
  assert.match(source,/expected_sha:/);
  assert.match(source,/github\.ref == 'refs\/heads\/main'/);
  assert.match(source,/EXPECTED_SHA.*inputs\.expected_sha/);
  assert.match(source,/environment: jusspay-woocommerce-staging/);
  assert.match(source,/JUSSPAY_WOOCOMMERCE_STAGING_DEPLOY_TOKEN/);
  assert.match(source,/JUSSPAY_WOOCOMMERCE_STAGING_ACCOUNT_ID/);
  assert.doesNotMatch(source,/JUSSPAY_STAGING_DEPLOY_TOKEN/);
});

test('Woo staging dry-runs exact config before deploy and rechecks live main',()=>{
  assert.match(source,/wrangler@4\.171\.0/);
  assert.match(source,/deploy --dry-run --config wrangler\.woocommerce-sandbox\.jsonc/);
  assert.match(source,/node --test test\/woocommerce-sandbox-config\.test\.mjs/);
  assert.match(source,/node scripts\/verify-staging-main\.mjs/);
  assert.match(source,/git diff --exit-code HEAD/);
});

test('Woo staging acceptance proves disabled money paths rather than inventing success',()=>{
  assert.match(source,/health\.status!==503/);
  assert.match(source,/configured!==false/);
  assert.match(source,/offer\.status!==503/);
  assert.match(source,/woocommerce_bridge_unavailable/);
  assert.match(source,/missing\.status!==404/);
  assert.doesNotMatch(source,/PAYMENTS_ENABLED.?=.?true|STRIPE_LIVE.?=.?true/);
});

test('Woo staging verifies the exact reviewed release before testing blocked payment paths', async()=>{
  const {spawnSync}=await import('node:child_process');
  assert.ok(source.includes('--name jusspay-woocommerce-sandbox --var "RELEASE_SHA:$GITHUB_SHA"'));
  const smoke=source.split("node --input-type=module <<'NODE'\n")[1].split('\n          NODE')[0];
  const sha='a'.repeat(40);
  for(const [scenario,expectedStatus,expectedRoutes] of [
    ['exact',0,'/v1/version,/v1/health,/v1/woocommerce/offer,/v1/woocommerce/not-a-route'],
    ['stale',1,'/v1/version'],
    ['missing',1,'/v1/version']
  ]){
    const mock=`
      const mode=process.env.SCENARIO;
      globalThis.fetch=async (url,opts)=>{
        const p=new URL(url).pathname;
        console.error(p);
        if(p==='/v1/version'&&opts?.cache!=='no-store')throw new Error('Unexpected cache policy');
        const replies={
          '/v1/version':[200,{ok:true,service:'JussPay',sha:mode==='exact'?process.env.GITHUB_SHA:mode==='stale'?'b'.repeat(40):undefined}],
          '/v1/health':[503,{configured:false}],
          '/v1/woocommerce/offer':[503,{error:'woocommerce_bridge_unavailable'}],
          '/v1/woocommerce/not-a-route':[404,{error:'not_found'}]
        };
        const [status,body]=replies[p];
        return new Response(JSON.stringify(body),{status});
      };
    `;
    const r=spawnSync(process.execPath,['--input-type=module','-e',mock+smoke],{
      encoding:'utf8',timeout:10000,
      env:{GITHUB_SHA:sha,JUSSPAY_WOOCOMMERCE_STAGING_URL:'https://jusspay-woocommerce-sandbox.example.workers.dev',SCENARIO:scenario}
    });
    assert.equal(r.status,expectedStatus,r.stderr);
    assert.equal(r.stderr.split('\n').filter(x=>x.startsWith('/v1/')).join(','),expectedRoutes);
    if(scenario==='exact')assert.equal(JSON.parse(r.stdout).sha,sha);
    else assert.match(r.stderr,/Woo staging release identity does not match the reviewed SHA/);
  }
});
