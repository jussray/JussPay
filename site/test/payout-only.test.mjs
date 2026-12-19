import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import only from '../payout-only-worker.mjs';
import site from '../worker.mjs';
import {packagePayoutAssets,payoutAssets} from '../../scripts/package-payout-assets.mjs';
const publicRoot=fileURLToPath(new URL('../public',import.meta.url));
const cfg=JSON.parse(readFileSync(new URL('../wrangler.payout-only.jsonc',import.meta.url)));
const request=(path,method='GET')=>new Request('https://jusspay.example.test'+path,{method});
const guardedEnv=(fetch)=>({
  ASSETS:{fetch},
  get AUTH(){throw Error('Unexpected AUTH access');},
  get BILLING_API(){throw Error('Unexpected billing access');}
});
test('calculator-only deployment config never claims a route or service binding',()=>{
  assert.equal(cfg.name,'jusspay-payout-only');
  assert.equal(cfg.workers_dev,false);
  assert.equal(cfg.preview_urls,false);
  assert.deepEqual(Object.keys(cfg).sort(),['assets','compatibility_date','main','name','preview_urls','workers_dev']);
  assert.deepEqual(cfg.assets,{directory:'./.payout-assets',binding:'ASSETS',run_worker_first:true});
});
test('packages exactly the two calculator assets and refuses a polluted directory',()=>{
  const out=mkdtempSync(join(tmpdir(),'jusspay-payout-assets-'));
  try {
    packagePayoutAssets(publicRoot,out);
    assert.deepEqual(readdirSync(out).sort(),[...payoutAssets].sort());
    for(const f of payoutAssets)assert.deepEqual(readFileSync(join(out,f)),readFileSync(join(publicRoot,f)));
    writeFileSync(join(out,'index.html'),'not allowed');
    assert.throws(()=>packagePayoutAssets(publicRoot,out),/unexpected_asset/);
  } finally {rmSync(out,{recursive:true,force:true});}
});
test('isolated Worker never reads assets for homepage, account, payment, or raw assets',async()=>{
  let calls=0;
  const env=guardedEnv(()=>{calls++;throw Error('Unexpected asset access');});
  for(const p of ['/','/account','/checkout','/webhook','/v1/version','/jbh/orders','/payout-check/extra','/payout-check-screen.data','/payout-check.mjs']) {
    assert.equal((await only.fetch(request(p),env)).status,404);
  }
  assert.equal(calls,0);
});
test('serves byte-identical reviewed calculator pages and refuses writes',async()=>{
  const env=guardedEnv(req=>new Response(readFileSync(join(publicRoot,new URL(req.url).pathname.slice(1)))));
  for(const p of ['/payout-check','/payout-check.js']) {
    const a=await only.fetch(request(p),env), b=await site.fetch(request(p),env);
    assert.equal(a.status,200);
    assert.deepEqual([...a.headers],[...b.headers]);
    assert.deepEqual(await a.arrayBuffer(),await b.arrayBuffer());
    assert.equal(await (await only.fetch(request(p,'HEAD'),env)).text(),'');
    const post=await only.fetch(request(p,'POST'),env);
    assert.equal(post.status,405);
    assert.equal(post.headers.get('allow'),'GET, HEAD');
  }
});
