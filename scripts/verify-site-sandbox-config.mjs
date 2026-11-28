import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

// Configuration inspection only. This does not prove a Worker exists or is
// deployed, that Access is configured, or that Stripe sandbox credentials work.
export function validateSandboxSiteConfig(sandbox,production){
  const failure={safe:false,deployed:false,accessVerified:false,billingService:null,authService:null};
  if(!record(sandbox)||!record(production))return failure;
  const allowed=['name','main','compatibility_date','workers_dev','preview_urls','assets','services','vars'];
  if(Object.keys(sandbox).some(k=>!allowed.includes(k))||
     production.name!=='jusspay-public'||production.workers_dev!==false||
     production.preview_urls!==false||!Array.isArray(production.services)||
     production.services.some(x=>x.binding==='BILLING_API')||
     (production.vars&&Object.hasOwn(production.vars,'SITE_BILLING_MODE')))return failure;
  if(sandbox.name!=='jusspay-public-sandbox'||
     sandbox.name===production.name||sandbox.main!==production.main||
     sandbox.compatibility_date!==production.compatibility_date||
     sandbox.workers_dev!==false||sandbox.preview_urls!==false||
     !equal(sandbox.assets,production.assets))return failure;
  const vars=sandbox.vars;
  if(!record(vars)||!['sandbox'].includes(vars.SITE_BILLING_MODE)||
     Object.keys(vars).some(k=>!['SITE_BILLING_MODE','SITE_AUTH_MODE'].includes(k)))return failure;
  if(!Array.isArray(sandbox.services)||sandbox.services.length<1||sandbox.services.length>2)return failure;
  const expected={BILLING_API:'jusspay-site-billing-sandbox',AUTH:'jusspay-site-auth-sandbox'};
  const found=new Set();
  for(const service of sandbox.services){
    if(!record(service)||Object.keys(service).sort().join(',')!=='binding,service'||
       !Object.hasOwn(expected,service.binding)||service.service!==expected[service.binding]||
       found.has(service.binding))return failure;
    found.add(service.binding);
  }
  if(!found.has('BILLING_API')||(found.has('AUTH')?vars.SITE_AUTH_MODE!=='cloudflare-access':
      Object.hasOwn(vars,'SITE_AUTH_MODE')))return failure;
  return {safe:true,deployed:false,accessVerified:false,billingService:expected.BILLING_API,
    authService:found.has('AUTH')?expected.AUTH:null};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
    const result=validateSandboxSiteConfig(read('../site/wrangler.sandbox.jsonc'),read('../site/wrangler.jsonc'));
    console.log(JSON.stringify(result,null,2));
    if(!result.safe)process.exitCode=1;
  }catch{console.error('Sandbox configuration verification failed');process.exitCode=1;}
}
