import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {verifyPublicRelease, verifyPublicReleaseFiles} from '../scripts/verify-public-release.mjs';

const html='<!DOCTYPE html><html lang="en"><body><main>Approved immersive site</main></body></html>';
const digest=body=>createHash('sha256').update(body).digest('hex');
const manifest={schema:'jusspay/live-immersive-html@v1',hostname:'jusspay.jussco.company',versionId:'944c8eb4-d0ad-4632-810e-e7a85c096e02',sha256:digest(html),bytes:Buffer.byteLength(html)};
const configuration={name:'jusspay-public',main:'./worker.mjs',workers_dev:false,preview_urls:false,assets:{directory:'./public',binding:'ASSETS',run_worker_first:true},services:[{binding:'AUTH',service:'jusspay-auth'}]};

test('accepts exact reviewed immersive HTML and required private auth binding',()=>{
  assert.deepEqual(verifyPublicRelease({html,manifest,config:configuration}),{ok:true,reason:null});
});
test('fails closed if public HTML is empty, stale or altered',()=>{
  for(const source of ['', '<!DOCTYPE html><html></html>',html.replace('Approved','Changed')]){
    const report=verifyPublicRelease({html:source,manifest,config:configuration});
    assert.equal(report.ok,false);
    assert.ok(report.reason);
  }
});
test('fails closed on stale manifest, different service, worker name or missing assets',()=>{
  const samples=[
    {html,manifest:{...manifest,sha256:'0'.repeat(64)},config:configuration},
    {html,manifest:{...manifest,bytes:1},config:configuration},
    {html,manifest,config:{...configuration,services:[{binding:'AUTH',service:'untrusted'}]}},
    {html,manifest,config:{...configuration,name:'jusspay'}},
    {html,manifest,config:{...configuration,assets:undefined}},
    {html,manifest,config:{...configuration,workers_dev:true}}
  ];
  for(const input of samples) assert.equal(verifyPublicRelease(input).ok,false);
});
test('actual checked-in immersive HTML matches the observed production digest',()=>{
  const checked=verifyPublicReleaseFiles();
  assert.deepEqual(checked,{ok:true,reason:null});
});
test('missing site sources prevent an unsafe deployment',()=>{
  const checked=verifyPublicReleaseFiles(new URL('file:///nonexistent-jusspay-build/'));
  assert.deepEqual(checked,{ok:false,reason:'source_files_unavailable'});
});
