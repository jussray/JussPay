// Read-only anonymous HTTP parity probe. Must pass before asset-based public release.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {FULL_SCENE_CSS} from '../site/scenery-fit.mjs';
import {PRODUCTION_RESPONSIVE_CSS} from '../site/responsive-polish.mjs';
import {COMMIT_HEADER,isCommit} from '../site/public-release-witness.mjs';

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


// Separate immutable public-response witness. Never normalize arbitrary provider markup:
// any difference from the exact reviewed live digest still blocks promotion.
function validProductionSnapshot(snapshot,sourceSha){
  return snapshot?.schema==='jusspay/production-response@v1'&&
    snapshot.hostname==='jusspay.jussco.company'&&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(snapshot.versionId||'')&&
    snapshot.sourceSha256===sourceSha&&
    /^[a-f0-9]{64}$/.test(snapshot.responseSha256||'')&&
    snapshot.responsiveCssSha256===digest(PRODUCTION_RESPONSIVE_CSS);
}
function stripReviewedResponsivePolish(html){
  if(typeof html!=='string')return null;
  const first=/<style>([\s\S]*?)<\/style>/i.exec(html);
  if(!first||!first[1].endsWith(PRODUCTION_RESPONSIVE_CSS)||
      html.indexOf(PRODUCTION_RESPONSIVE_CSS)!==html.lastIndexOf(PRODUCTION_RESPONSIVE_CSS))return null;
  const at=first.index+first[0].length-'</style>'.length-PRODUCTION_RESPONSIVE_CSS.length;
  return html.slice(0,at)+html.slice(at+PRODUCTION_RESPONSIVE_CSS.length);
}

export async function verifyPublicHttpParity({previewUrl,sha256,productionSnapshot,expectedPreviewSha,fetchImpl=fetch}={}){
  const preview=safePreview(previewUrl);
  if(!preview)return{ok:false,reason:'preview_url_required'};
  if(expectedPreviewSha!==undefined){
    if(!isCommit(expectedPreviewSha))return{ok:false,reason:'preview_commit_invalid'};
    if(!/^jusspay-public-qa\.[a-z0-9-]+\.workers\.dev$/.test(new URL(preview).hostname))
      return{ok:false,reason:'preview_url_required'};
  }
  if(!/^[0-9a-f]{64}$/.test(sha256||''))return{ok:false,reason:'source_digest_invalid'};
  if(productionSnapshot!==undefined&&!validProductionSnapshot(productionSnapshot,sha256))return{ok:false,reason:'production_snapshot_invalid'};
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
        if(c.status===404&&(cache!=='no-store'||r.headers.get('x-content-type-options')!=='nosniff'))return{ok:false,reason:'response_headers_mismatch'};
        if(c.path==='/'&&c.method==='GET'){
          if(origin===preview&&expectedPreviewSha!==undefined&&r.headers.get(COMMIT_HEADER)!==expectedPreviewSha)
            return{ok:false,reason:'preview_commit_mismatch'};
          const html=await r.text();
          let normalized=origin===preview?stripReviewedStyle(html):html;
          if(origin===preview&&productionSnapshot)normalized=stripReviewedResponsivePolish(normalized);
          const expected=origin===PRODUCTION&&productionSnapshot?productionSnapshot.responseSha256:sha256;
          if(!normalized||digest(normalized)!==expected)return{ok:false,reason:'html_digest_mismatch'};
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
  let manifest,productionSnapshot;
  try{manifest=JSON.parse(readFileSync(new URL('../site/production-html.lock.json',import.meta.url),'utf8'));
    productionSnapshot=JSON.parse(readFileSync(new URL('../site/production-response.lock.json',import.meta.url),'utf8'));
    if(!validProductionSnapshot(productionSnapshot,manifest.sha256))throw Error('invalid production witness');
  }
  catch{console.error('Public rollout blocked: production source lock unavailable');process.exit(1);}
  verifyPublicHttpParity({previewUrl:process.env.JUSSPAY_PUBLIC_PREVIEW_URL,sha256:manifest.sha256,productionSnapshot,
    expectedPreviewSha:process.env.JUSSPAY_EXPECTED_PREVIEW_SHA??''})
    .then(x=>{
      if(!x.ok){console.error('Public rollout blocked: '+x.reason);process.exitCode=1;}
      else console.log('Public HTTP parity verified against production using anonymous requests.');
    })
    .catch(()=>{console.error('Public rollout blocked: unexpected probe failure');process.exitCode=1;});
}
