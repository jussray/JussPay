import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {verifyPublicHttpParity} from '../scripts/verify-public-http-parity.mjs';
import {FULL_SCENE_CSS} from '../site/scenery-fit.mjs';

const html='<!DOCTYPE html><html><head></head><body>JussPay immersive</body></html>';
const sceneryStyle=`<style id="full-scene-viewport-fit">${FULL_SCENE_CSS}</style>`;
const sha256=createHash('sha256').update(html).digest('hex');
const prod='https://jusspay.jussco.company';
const preview='https://jusspay-public-qa.workers.dev';
function mockFetch({mutate,seen=[]}={}){
  return async (uri,options={})=>{
    const u=new URL(uri),method=options.method||'GET';seen.push({hostname:u.hostname,path:u.pathname,method,redirect:options.redirect});
    let status=200,body='';
    if(u.pathname==='/')body=method==='HEAD'?'':u.origin===prod?html:html.replace('</head>',sceneryStyle+'</head>');
    else if(u.pathname==='/account/session'&&method==='GET'){status=401;body=JSON.stringify({error:'authentication_required'});}
    else if(u.pathname==='/account/session'&&method==='POST'){status=405;body=JSON.stringify({error:'method_not_allowed'});}
    else {status=404;body='Not Found';}
    const headers={'cache-control':'no-store','x-content-type-options':'nosniff','content-type':u.pathname==='/'?'text/html; charset=utf-8':u.pathname==='/account/session'?'application/json':'text/plain'};
    const row=mutate?.({host:u.hostname,path:u.pathname,method,status,body,headers})||{status,body,headers};
    return new Response(method==='HEAD'?null:row.body,{status:row.status,headers:row.headers});
  };
}
test('requires a separate valid HTTPS preview URL without probing any endpoint',async()=>{
  let calls=0;
  for(const bad of [undefined,'','http://example.com','https://jusspay.jussco.company','https://u:p@safe.example','https://safe.example/a','https://safe.example/?x=1']){
    const r=await verifyPublicHttpParity({previewUrl:bad,sha256,fetchImpl:async()=>{calls++;throw Error('unexpected');}});
    assert.equal(r.ok,false);
  }
  assert.equal(calls,0);
});
test('matches immutable production HTML and only the approved scenery CSS delta in preview',async()=>{
  const seen=[];
  const r=await verifyPublicHttpParity({previewUrl:preview,sha256,fetchImpl:mockFetch({seen})});
  assert.deepEqual(r,{ok:true,reason:null});
  assert.equal(seen.length,10);
  assert.ok(seen.every(x=>x.redirect==='error'));
  assert.ok(seen.some(x=>x.hostname==='jusspay-public-qa.workers.dev'));
  assert.ok(seen.some(x=>x.hostname==='jusspay.jussco.company'));
});
test('fails closed when preview content, account authorization or cache behavior differs',async()=>{
  const changes=[
    row=>row.host==='jusspay-public-qa.workers.dev'&&row.path==='/'&&row.method==='GET'?{...row,body:html+'changed'}:row,
    row=>row.host==='jusspay-public-qa.workers.dev'&&row.path==='/account/session'&&row.method==='GET'?{...row,status:200,body:'{}'}:row,
    row=>row.host==='jusspay-public-qa.workers.dev'&&row.path==='/'&&row.method==='GET'?{...row,headers:{...row.headers,'cache-control':'public, max-age=300'}}:row
  ];
  for(const mutate of changes)assert.equal((await verifyPublicHttpParity({previewUrl:preview,sha256,fetchImpl:mockFetch({mutate})})).ok,false);
});
test('provider failures and invalid manifest digests never grant deploy authorization',async()=>{
  assert.equal((await verifyPublicHttpParity({previewUrl:preview,sha256:'bad',fetchImpl:mockFetch()})).ok,false);
  assert.equal((await verifyPublicHttpParity({previewUrl:preview,sha256,fetchImpl:async()=>{throw Error('network unavailable')}})).ok,false);
});
test('denies preview without exact reviewed scenery CSS, with duplicates, or with other HTML changes',async()=>{
  const previewHost='jusspay-public-qa.workers.dev';
  const cases=[
    row=>row.host===previewHost&&row.path==='/'&&row.method==='GET'?{...row,body:html}:row,
    row=>row.host===previewHost&&row.path==='/'&&row.method==='GET'?{...row,body:row.body.replace(sceneryStyle,sceneryStyle+sceneryStyle)}:row,
    row=>row.host===previewHost&&row.path==='/'&&row.method==='GET'?{...row,body:row.body.replace('background-size: contain','background-size: cover')}:row,
    row=>row.host===previewHost&&row.path==='/'&&row.method==='GET'?{...row,body:row.body+'<script>alert(1)</script>'}:row,
  ];
  for(const mutate of cases)assert.deepEqual(await verifyPublicHttpParity({previewUrl:preview,sha256,fetchImpl:mockFetch({mutate})}),{ok:false,reason:'html_digest_mismatch'});
});


test('reviewed production response and exact recovered responsive CSS are separately pinned',async()=>{
  const {PRODUCTION_RESPONSIVE_CSS:css}=await import('../site/responsive-polish.mjs');
  const source=html.replace('</head>','<style>body{color:black}</style></head>');
  const live=source.replace('</style>',css+'</style>').replace('</body>','\n</body>');
  const candidate=source.replace('</style>',css+'</style>').replace('</head>',sceneryStyle+'</head>');
  const hash=x=>createHash('sha256').update(x).digest('hex');
  const snapshot={schema:'jusspay/production-response@v1',hostname:'jusspay.jussco.company',versionId:'1b33bac9-1443-47ae-9b54-a9d8fda230c6',sourceSha256:hash(source),responseSha256:hash(live),responsiveCssSha256:hash(css)};
  const run=async (change=x=>x,lock=snapshot)=>verifyPublicHttpParity({previewUrl:preview,sha256:hash(source),productionSnapshot:lock,fetchImpl:mockFetch({mutate:row=>{
    if(row.path==='/'&&row.method==='GET')row={...row,body:row.host==='jusspay.jussco.company'?live:candidate};
    return change(row);
  }})});
  assert.deepEqual(await run(),{ok:true,reason:null});
  for(const change of [
    row=>row.host==='jusspay.jussco.company'&&row.path==='/'&&row.method==='GET'?{...row,body:row.body+'unreviewed'}:row,
    row=>row.host==='jusspay-public-qa.workers.dev'&&row.path==='/'&&row.method==='GET'?{...row,body:row.body.replace(css,'')}:row,
    row=>row.host==='jusspay-public-qa.workers.dev'&&row.path==='/'&&row.method==='GET'?{...row,body:row.body.replace(css,css+css)}:row,
    row=>row.host==='jusspay-public-qa.workers.dev'&&row.path==='/'&&row.method==='GET'?{...row,body:row.body+'<script>unexpected()</script>'}:row,
    row=>row.status===404?{...row,headers:{...row.headers,'x-content-type-options':''}}:row
  ])assert.equal((await run(change)).ok,false);
  assert.equal((await run(x=>x,{...snapshot,responsiveCssSha256:'0'.repeat(64)})).ok,false);
});

test('exact staging parity rejects a stale or unstamped public Worker even when its HTML matches', async () => {
  const expectedPreviewSha = 'a'.repeat(40);
  for (const commit of [null, 'b'.repeat(40), expectedPreviewSha]) {
    const r = await verifyPublicHttpParity({
      previewUrl: 'https://jusspay-public-qa.example.workers.dev', sha256, expectedPreviewSha,
      fetchImpl: mockFetch({mutate(row) {
        if (row.host !== 'jusspay-public-qa.example.workers.dev' || row.path !== '/' || row.method !== 'GET' || commit === null) return row;
        return {...row,headers:{...row.headers,'x-jusspay-public-commit':commit}};
      }})
    });
    assert.deepEqual(r, commit === expectedPreviewSha ? {ok:true,reason:null} : {ok:false,reason:'preview_commit_mismatch'});
  }
});

test('exact staging parity refuses invalid SHA or non-QA worker before fetching', async () => {
  const never = async () => assert.fail('must not fetch');
  assert.deepEqual(await verifyPublicHttpParity({
    previewUrl:'https://jusspay-public-qa.example.workers.dev', sha256, expectedPreviewSha:'main', fetchImpl:never
  }), {ok:false,reason:'preview_commit_invalid'});
  assert.deepEqual(await verifyPublicHttpParity({
    previewUrl:'https://other-worker.example.workers.dev', sha256, expectedPreviewSha:'a'.repeat(40), fetchImpl:never
  }), {ok:false,reason:'preview_url_required'});
});
