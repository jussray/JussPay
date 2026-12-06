// Read-only anonymous HTTP parity probe. Must pass before asset-based public release.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {FULL_SCENE_CSS} from '../site/scenery-fit.mjs';

const PRODUCTION='https://jusspay.jussco.company';
const cases=[
  {path:'/',method:'GET',status:200},
  {path:'/',method:'HEAD',status:200},
  {path:'/account/session',method:'GET',status:401,error:'authentication_required'},
  {path:'/account/session',method:'POST',status:405,error:'method_not_allowed'},
  {path:'/__jusspay_preview_probe_not_found__',method:'GET',status:404}
];
function safePreview(url){
  try{
    const u=new URL(url);
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.pathname!=='/'||u.search||u.hash||u.origin===PRODUCTION||!u.hostname.includes('.'))return null;
    return u.origin;
  }catch{return null;}
}
const digest=x=>createHash('sha256').update(x,'utf8').digest('hex');
// Only the precise presentation-only CSS insertion is permitted to differ in preview.
// Other markup changes, missing fit CSS and duplicates all block promotion.
const reviewedStyle='<style id="full-scene-viewport-fit">'+FULL_SCENE_CSS+'</style>';
function stripReviewedStyle(html){
  if(!html.includes(reviewedStyle))return null;
  const without=html.replace(reviewedStyle,'');
  return without.includes('id="full-scene-viewport-fit"')?null:without;
}

export async function verifyPublicHttpParity({previewUrl,sha256,fetchImpl=fetch}={}){
  const preview=safePreview(previewUrl);
  if(!preview)return{ok:false,reason:'preview_url_required'};
  if(!/^[0-9a-f]{64}$/.test(sha256||''))return{ok:false,reason:'source_digest_invalid'};
  try{
    const findings=[];
    for(const origin of [PRODUCTION,preview]){
      const results=[];
      for(const c of cases){
        const r=await fetchImpl(new URL(c.path,origin),{
          method:c.method,redirect:'error',signal:AbortSignal.timeout(9000),
          headers:{'cache-control':'no-store'}
        });
        if(r.status!==c.status)return{ok:false,reason:'http_contract_mismatch'};
        const cache=r.headers.get('cache-control');
        if(c.path==='/'&&(cache!=='no-store'||r.headers.get('x-content-type-options')!=='nosniff'||!r.headers.get('content-type')?.startsWith('text/html')))
          return{ok:false,reason:'response_headers_mismatch'};
        if(c.path==='/'&&c.method==='GET'){
          const html=await r.text();
          const normalized=origin===preview?stripReviewedStyle(html):html;
          if(!normalized||digest(normalized)!==sha256)return{ok:false,reason:'html_digest_mismatch'};
        }
        if(c.error){
          const data=await r.json();
          if(data?.error!==c.error)return{ok:false,reason:'anonymous_auth_mismatch'};
        }
        results.push({path:c.path,method:c.method,status:r.status,cache:c.path==='/'?cache:undefined});
      }
      findings.push(results);
    }
    if(JSON.stringify(findings[0])!==JSON.stringify(findings[1]))return{ok:false,reason:'runtime_parity_mismatch'};
    return{ok:true,reason:null};
  }catch{return{ok:false,reason:'http_probe_failed'};}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  let manifest;
  try{manifest=JSON.parse(readFileSync(new URL('../site/production-html.lock.json',import.meta.url),'utf8'));}
  catch{console.error('Public rollout blocked: production source lock unavailable');process.exit(1);}
  verifyPublicHttpParity({previewUrl:process.env.JUSSPAY_PUBLIC_PREVIEW_URL,sha256:manifest.sha256})
    .then(x=>{
      if(!x.ok){console.error('Public rollout blocked: '+x.reason);process.exitCode=1;}
      else console.log('Public HTTP parity verified against production using anonymous requests.');
    })
    .catch(()=>{console.error('Public rollout blocked: unexpected probe failure');process.exitCode=1;});
}
