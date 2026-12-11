import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import worker from '../worker.mjs';

const sha=value=>createHash('sha256').update(value,'utf8').digest('hex');
const env={ASSETS:{fetch:async()=>new Response('<!doctype html><html><head><style>body{color:black}</style><style id="second">p{color:blue}</style></head><body></body></html>',{headers:{'content-type':'text/html'}})}};

test('the recovered responsive CSS matches the exact live production suffix',async()=>{
  const {PRODUCTION_RESPONSIVE_CSS}=await import('../responsive-polish.mjs');
  assert.equal(PRODUCTION_RESPONSIVE_CSS.length,3852);
  assert.equal(sha(PRODUCTION_RESPONSIVE_CSS),'2e15433332988944c4a3bd211bc770bb7feb99134b33a25de217aaa110a843c1');
});

test('unknown public paths retain the production nosniff header',async()=>{
  const response=await worker.fetch(new Request('https://jusspay.jussco.company/__missing__'),env);
  assert.equal(response.status,404);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(response.headers.get('x-content-type-options'),'nosniff');
});

test('the responsive polish is appended only to the first head style before the scenery fit',async()=>{
  const {PRODUCTION_RESPONSIVE_CSS}=await import('../responsive-polish.mjs');
  const saved=globalThis.HTMLRewriter;
  class FixtureRewriter {
    handlers=[];
    on(selector,handler){this.handlers.push([selector,handler]);return this}
    transform(response){return new Response(new ReadableStream({start:async controller=>{
      let html=await response.text();
      for(const [selector,handler] of this.handlers){
        if(selector==='head > style')html=html.replace(/<style(?: [^>]*)?>[\s\S]*?<\/style>/g,tag=>{let suffix='';handler.element({append(value){suffix+=value}});return tag.replace('</style>',suffix+'</style>')});
        if(selector==='head'){let suffix='';handler.element({append(value){suffix+=value}});html=html.replace('</head>',suffix+'</head>')}
      }
      controller.enqueue(new TextEncoder().encode(html));controller.close();
    }}),{status:response.status,headers:response.headers})}
  }
  globalThis.HTMLRewriter=FixtureRewriter;
  try{
    const html=await(await worker.fetch(new Request('https://jusspay.jussco.company/'),env)).text();
    assert.ok(html.includes('<style>body{color:black}'+PRODUCTION_RESPONSIVE_CSS+'</style>'));
    assert.ok(html.includes('<style id="second">p{color:blue}</style>'));
    assert.equal(html.split(PRODUCTION_RESPONSIVE_CSS).length,2);
    assert.ok(html.indexOf(PRODUCTION_RESPONSIVE_CSS)<html.indexOf('id="full-scene-viewport-fit"'));
  }finally{if(saved===undefined)delete globalThis.HTMLRewriter;else globalThis.HTMLRewriter=saved}
});
