import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {COMMIT_HEADER,BODY_HEADER,isCommit} from '../site/public-release-witness.mjs';
export const navigationQaOrigin=value=>{
  try { const u=new URL(value); return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.pathname==='/'&&!u.search&&!u.hash&&/^jusspay-public-navigation-qa\.[a-z0-9-]+\.workers\.dev$/.test(u.hostname)?u.origin:null; }catch{return null;}
};
export async function verifyNavigationQa({url,sha,fetchImpl=fetch}={}){
  const origin=navigationQaOrigin(url);
  if(!origin||!isCommit(sha)||sha==='0'.repeat(40))return false;
  try{
    const get=path=>fetchImpl(new URL(path,origin),{method:'GET',redirect:'error',signal:AbortSignal.timeout(9000),headers:{'cache-control':'no-store'}});
    const index=await get('/');
    if(index.status!==200||index.headers.get(COMMIT_HEADER)!==sha||index.headers.get('cache-control')!=='no-store')return false;
    const html=await index.text();
    if(index.headers.get(BODY_HEADER)!==createHash('sha256').update(html,'utf8').digest('hex')||html.split('<script src="/public-nav.js" defer></script>').length!==2)return false;
    for(const [path,status] of [['/public-nav.js',200],['/explore',200],['/pricing',200],['/solutions',200],['/support',200],['/sign-in',503],['/create-account',503],['/account',404],['/checkout',404]]){
      const r=await get(path);if(r.status!==status||r.headers.get('cache-control')!=='no-store')return false;
    }
    return true;
  }catch{return false;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const valid=await verifyNavigationQa({url:process.env.JUSSPAY_NAVIGATION_QA_URL,sha:process.env.GITHUB_SHA});
  if(!valid){console.error('NAVIGATION_QA_CONTRACT_NOT_VERIFIED');process.exitCode=1;}
  else console.log('Anonymous navigation QA exact response verified; account and payment remain unavailable.');
}
