import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
import {PRODUCTION_RESPONSIVE_CSS} from '../site/responsive-polish.mjs';
import {FULL_SCENE_CSS} from '../site/scenery-fit.mjs';
import {NAV_FRAGMENT} from '../site/public-navigation.mjs';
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
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const fitStyle='<style id="full-scene-viewport-fit">'+FULL_SCENE_CSS+'</style>';
// These controls are the actual reviewed asset's button attributes and text
// consumed by public-nav.js. A script tag alone cannot prove they exist.
const controls=[
 '<button class="nav-signin" data-enter="">Sign In</button>',
 '<button class="primary" data-enter="">Create Account</button>',
 '<button data-enter="">Sign In</button>',
 '<button data-info="Explore JussPay">Explore JussPay ',
 '<button data-info="Pricing">Pricing</button>',
 '<button data-info="Solutions">Solutions ',
 '<button data-info="Support">Support</button>',
];
const once=(s,fragment)=>s.includes(fragment)&&s.indexOf(fragment)===s.lastIndexOf(fragment);
function expectedHomepage(){
  const source=readFileSync(new URL('../site/public/index.html',import.meta.url));
  const lock=JSON.parse(readFileSync(new URL('../site/production-html.lock.json',import.meta.url),'utf8'));
  if(lock.schema!=='jusspay/live-immersive-html@v1'||lock.hostname!=='jusspay.jussco.company'||
     lock.bytes!==source.length||lock.sha256!==digest(source))return null;
  const html=source.toString('utf8');
  if(!Buffer.from(html,'utf8').equals(source)||!once(html,'<head>')||!once(html,'</head>')||
     html.includes(PRODUCTION_RESPONSIVE_CSS)||html.includes('id="full-scene-viewport-fit"')||html.includes(NAV_FRAGMENT)||
     !controls.every(marker=>once(html,marker)))return null;
  const headStart=html.indexOf('<head>'),headEnd=html.indexOf('</head>');
  const primaryStyle=html.indexOf('<style>',headStart),styleEnd=html.indexOf('</style>',primaryStyle);
  if(primaryStyle<headStart||styleEnd<primaryStyle||styleEnd>=headEnd)return null;
  // Match the checked-out Worker HTMLRewriter: append responsive CSS inside
  // the first primary head style, append only fit CSS and nav fragment at head end.
  return Buffer.from(html.slice(0,styleEnd)+PRODUCTION_RESPONSIVE_CSS+
    html.slice(styleEnd,headEnd)+fitStyle+NAV_FRAGMENT+html.slice(headEnd),'utf8');
}
export async function verifyNavigationQa({url,sha,fetchImpl=fetch}={}){
  const origin=navigationQaOrigin(url);
  if(!origin||!isCommit(sha)||sha==='0'.repeat(40))return false;
  try{
    const get=path=>fetchImpl(new URL(path,origin),{method:'GET',redirect:'error',signal:AbortSignal.timeout(9000),headers:{'cache-control':'no-store'}});
    const index=await get('/');
    if(index.status!==200||index.headers.get(COMMIT_HEADER)!==sha||index.headers.get('cache-control')!=='no-store'||mediaType(index)!=='text/html')return false;
    const expectedHome=expectedHomepage();
    if(!expectedHome)return false;
    const body=Buffer.from(await index.arrayBuffer());
    if(!body.equals(expectedHome)||index.headers.get(BODY_HEADER)!==digest(body))return false;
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
