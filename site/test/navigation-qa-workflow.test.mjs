import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import worker from '../worker.mjs';
import {navigationQaOrigin,verifyNavigationQa} from '../../scripts/verify-navigation-qa.mjs';
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const source=read('../../.github/workflows/jusspay-navigation-qa.yml');const config=JSON.parse(read('../wrangler.navigation-qa.jsonc'));
const sha='a'.repeat(40),url='https://jusspay-public-navigation-qa.fixture.workers.dev';
test('manual isolated navigation QA uses no production routing or identity/billing bindings',()=>{
 assert.match(source,/^on:\n  workflow_dispatch:/m);assert.doesNotMatch(source,/^  (push|pull_request|workflow_run|schedule):/m);
 assert.equal(source.match(/if: github.ref == 'refs\/heads\/main'/g)?.length,2);assert.match(source,/\"\$EXPECTED_SHA\" == \"\$GITHUB_SHA\"/);assert.match(source,/environment: jusspay-navigation-staging/);
 assert.deepEqual(Object.keys(config).sort(),['assets','compatibility_date','main','name','preview_urls','vars','workers_dev'].sort());assert.equal(config.name,'jusspay-public-navigation-qa');assert.deepEqual(config.vars,{SITE_ACCOUNT_SIGNIN_ENABLED:'false',SITE_GOOGLE_SIGNIN_ENABLED:'false',SITE_APPLE_SIGNIN_ENABLED:'false',SITE_BILLING_MODE:'disabled',SITE_PUBLIC_NAV_ENABLED:'true',SITE_ACCOUNT_REGISTRATION_ENABLED:'false'});
 assert.deepEqual(source.match(/secrets\.[A-Z0-9_]+/g),['secrets.JUSSPAY_NAVIGATION_QA_DEPLOY_TOKEN']);assert.match(source,/verify-staging-main\.mjs/);assert.match(source,/wrangler@4\.171\.0/);assert.match(source,/--var "PUBLIC_RELEASE_SHA:\$GITHUB_SHA"/);assert.match(source,/verify-navigation-qa\.mjs/);assert.doesNotMatch(source,/verify-public-http-parity|--preview-sign-in|versions deploy/);
});
const html='<html><script src="/public-nav.js" defer></script></html>';
const fake=({changedPath,changedStatus,changedSha=sha,changedHtml=html,bodyHash,changedBody,changedType}={})=>async(u,init)=>{
 assert.equal(u.origin,url);assert.equal(init.method,'GET');assert.equal(init.redirect,'error');
 const headers=new Headers({'cache-control':'no-store'});
 if(u.pathname==='/'){
  headers.set('content-type','text/html; charset=utf-8');
  headers.set('x-jusspay-public-commit',changedSha);
  headers.set('x-jusspay-public-body-sha256',bodyHash??createHash('sha256').update(changedHtml).digest('hex'));
  return new Response(changedHtml,{status:200,headers});
 }
 const local=await worker.fetch(new Request(u),config.vars);
 if(u.pathname!==changedPath)return local;
 if(changedType) headers.set('content-type',changedType);
 else headers.set('content-type',local.headers.get('content-type')??'text/plain; charset=utf-8');
 return new Response(changedBody??await local.text(),{status:changedStatus??local.status,headers});
};
test('exact navigation proof remains anonymous and rejects altered source or route behavior',async()=>{
 assert.equal(navigationQaOrigin('https://jusspay.jussco.company'),null);assert.equal(navigationQaOrigin('https://jusspay-public-qa.fixture.workers.dev'),null);assert.equal(navigationQaOrigin(url),url);
 assert.equal(await verifyNavigationQa({url,sha,fetchImpl:fake()}),true);
 for(const opts of [{changedPath:'/sign-in',changedStatus:200},{changedPath:'/checkout',changedStatus:200},{changedPath:'/pricing',changedStatus:404},{changedSha:'b'.repeat(40)},{changedHtml:html+html},{bodyHash:'c'.repeat(64)}])assert.equal(await verifyNavigationQa({url,sha,fetchImpl:fake(opts)}),false);
});
test('stale scripts, generic informational pages and false disabled states are rejected',async()=>{
 for(const opts of [
   {changedPath:'/public-nav.js',changedBody:'console.log("placeholder")'},
   {changedPath:'/public-nav.js',changedType:'text/html; charset=utf-8'},
   {changedPath:'/pricing',changedBody:'<h1>Explore JussPay</h1>generic'},
   {changedPath:'/support',changedType:'text/plain'},
   {changedPath:'/sign-in',changedBody:'<form><input type=password></form>'},
   {changedPath:'/create-account',changedBody:'generic unavailable'},
   {changedPath:'/account',changedBody:'customer placeholder'},
   {changedPath:'/checkout',changedBody:'payment placeholder'},
 ]) assert.equal(await verifyNavigationQa({url,sha,fetchImpl:fake(opts)}),false,opts.changedPath);
});
