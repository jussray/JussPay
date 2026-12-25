import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import worker from '../site/worker.mjs';
import {COMMIT_HEADER,BODY_HEADER,isCommit} from '../site/public-release-witness.mjs';
export const navigationQaOrigin=value=>{
  try { const u=new URL(value); return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.pathname==='/'&&!u.search&&!u.hash&&/^jusspay-public-navigation-qa\.[a-z0-9-]+\.workers\.dev$/.test(u.hostname)?u.origin:null; }catch{return null;}
};
const anonymousNavigationEnv=Object.freeze({SITE_PUBLIC_NAV_ENABLED:'true',SITE_ACCOUNT_SIGNIN_ENABLED:'false',SITE_ACCOUNT_REGISTRATION_ENABLED:'false',SITE_GOOGLE_SIGNIN_ENABLED:'false',SITE_APPLE_SIGNIN_ENABLED:'false',SITE_BILLING_MODE:'disabled'});
const routeContracts=[
 ['/public-nav.js',200,'text/javascript',["document.addEventListener('click'","location.assign(destination)","'/sign-in'","'/create-account'","'/explore'","'/pricing'","'/solutions'","'/support'"]],
 ['/explore',200,'text/html',['<h1>Explore JussPay</h1>','Explore account services, product solutions and pricing.']],
 ['/pricing',200,'text/html',['<h1>Pricing</h1>','No purchasable plan is represented as available on this page.']],
 ['/solutions',200,'text/html',['<h1>Solutions</h1>','payment and settlement capabilities require independent provider approval.']],
 ['/support',200,'text/html',['<h1>Support</h1>','A public support ticket channel has not yet been configured.']],
 ['/sign-in',503,'text/html',['<h1>Sign in</h1>','No account access is granted.']],
 ['/create-account',503,'text/html',['<h1>Create account</h1>','Verified account registration is not currently configured.']],
 ['/account',404,'text/plain',['Not Found']],
 ['/checkout',404,'text/plain',['Not Found']],
];
const mediaType=response=>response.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase();
export async function verifyNavigationQa({url,sha,fetchImpl=fetch}={}){
  const origin=navigationQaOrigin(url);
  if(!origin||!isCommit(sha)||sha==='0'.repeat(40))return false;
  try{
    const get=path=>fetchImpl(new URL(path,origin),{method:'GET',redirect:'error',signal:AbortSignal.timeout(9000),headers:{'cache-control':'no-store'}});
    const index=await get('/');
    if(index.status!==200||index.headers.get(COMMIT_HEADER)!==sha||index.headers.get('cache-control')!=='no-store'||mediaType(index)!=='text/html')return false;
    const html=await index.text();
    if(index.headers.get(BODY_HEADER)!==createHash('sha256').update(html,'utf8').digest('hex')||html.split('<script src="/public-nav.js" defer></script>').length!==2)return false;
    for(const [path,status,type,markers] of routeContracts){
      const r=await get(path);
      if(r.status!==status||r.headers.get('cache-control')!=='no-store'||mediaType(r)!==type)return false;
      const actual=await r.text();
      if(!markers.every(marker=>actual.includes(marker)))return false;
      // Compare against the exact checked-out handler with deliberately disabled identity and billing.
      // Byte equality avoids executing remotely supplied JavaScript or accepting generic status pages.
      const expected=await worker.fetch(new Request(new URL(path,origin)),anonymousNavigationEnv);
      if(expected.status!==status||mediaType(expected)!==type||actual!==await expected.text())return false;
    }
    return true;
  }catch{return false;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const valid=await verifyNavigationQa({url:process.env.JUSSPAY_NAVIGATION_QA_URL,sha:process.env.GITHUB_SHA});
  if(!valid){console.error('NAVIGATION_QA_CONTRACT_NOT_VERIFIED');process.exitCode=1;}
  else console.log('Anonymous navigation QA exact response verified; account and payment remain unavailable.');
}
