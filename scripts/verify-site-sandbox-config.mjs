import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function validateSandboxSiteConfig(sandbox,production){
  const failure={safe:false,deployed:false,authService:null,billingService:null};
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
  if(!record(sandbox.vars)||!equal(sandbox.vars,{
    SITE_BILLING_MODE:'sandbox',SITE_REGISTRATION_ENABLED:'false'
  }))return failure;
  if(!Array.isArray(sandbox.services)||sandbox.services.length!==2)return failure;
  const expected={
    AUTH:'jusspay-auth-promptos-sandbox',
    BILLING_API:'jusspay-promptos-sandbox'
  };
  const found=new Set();
  for(const service of sandbox.services){
    if(!record(service)||Object.keys(service).sort().join(',')!=='binding,service'||
       !Object.hasOwn(expected,service.binding)||service.service!==expected[service.binding]||
       found.has(service.binding))return failure;
    found.add(service.binding);
  }
  if(found.size!==2)return failure;
  return {safe:true,deployed:false,authService:expected.AUTH,billingService:expected.BILLING_API};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
    const result=validateSandboxSiteConfig(read('../site/wrangler.sandbox.jsonc'),read('../site/wrangler.jsonc'));
    console.log(JSON.stringify(result,null,2));
    if(!result.safe)process.exitCode=1;
  }catch{console.error('Sandbox configuration verification failed');process.exitCode=1;}
}
