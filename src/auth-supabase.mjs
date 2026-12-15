import cloudflareAccess from './auth-cloudflare-access.mjs';
import {isGoogleIssuer,verifyPromptosGoogle} from './auth-google.mjs';
const json=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
// Only deployment-owned, explicitly enabled issuer slots may receive visitor
// credentials. Preserve the legacy issuer; never derive a destination from JWT claims.
function configuredIssuers(env){
 const registry=new Map();
 const add=(origin,key,additional=false)=>{
  if(typeof origin!=='string'||typeof key!=='string'||!key)throw Error('AUTH_CONFIG');
  const u=new URL(origin);
  if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||
     u.pathname!=='/'||u.origin!==origin)throw Error('AUTH_CONFIG');
  if(additional&&(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(origin)||
    !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)))throw Error('AUTH_CONFIG');
  const issuer=origin+'/auth/v1';
  if(registry.has(issuer))throw Error('AUTH_CONFIG');
  registry.set(issuer,{origin,key});
 };
 add(env.SUPABASE_URL,env.SUPABASE_API_KEY);
 for(const prefix of ['CHIEF','THINK_TANK']){
  if(env[prefix+'_SUPABASE_AUTH_ENABLED']==='true'){
   add(env[prefix+'_SUPABASE_URL'],env[prefix+'_SUPABASE_API_KEY'],true);
  }
 }
 return registry;
}
export default {async fetch(request,env){
  try{
    if(new URL(request.url).pathname!=='/verify'||request.method!=='POST')return json({error:'not_found'},404);
    // Private JussPay verifier: never mint a JussPay-scoped identity for other audiences.
    const body=await request.text();
    if(body.length>256)return json({error:'request_too_large'},413);
    let context;try{context=JSON.parse(body);}catch{return json({error:'invalid_request'},400);}
    if(context?.audience!=='jusspay')return json({error:'invalid_audience'},401);
    const authorization=request.headers.get('authorization');
    if(!authorization?.startsWith('Bearer ')||authorization.length>8192)return json({error:'invalid_token'},401);
    const token=authorization.slice(7);const segments=token.split('.');let claims;
    try{if(segments.length!==3||segments.some(s=>!s||!/^[a-zA-Z0-9_-]+$/.test(s)))throw Error();claims=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(segments[1].replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))));}catch{return json({error:'invalid_token'},401);}
    // Dispatch on the *untrusted* issuer only to select an independent verifier.
    // Neither route ever grants access from parsed claims without signature or provider proof.
    if(isGoogleIssuer(claims.iss))return verifyPromptosGoogle(token,env);
    // Cloudflare identities use their own issuer-qualified namespace. The
    // dedicated verifier checks the application audience and signature.
    // Do not link old billing subjects by email or bypass founder MFA.
    if(env.CLOUDFLARE_ACCESS_AUTH_ENABLED==='true' &&
       typeof env.ACCESS_ISSUER==='string' && claims.iss===env.ACCESS_ISSUER){
      return cloudflareAccess.fetch(new Request(request.url,{
        method:'POST',headers:request.headers,body
      }),env);
    }
    let registry;
    try{registry=configuredIssuers(env);}catch{return json({error:'auth_not_configured'},503);}
    const provider=registry.get(claims.iss);
    if(!provider)return json({error:'invalid_token'},401);
    const {origin,key}=provider;
    const now=Date.now()/1000;const issuer=`${origin}/auth/v1`;
    // Parsed claims may deny a request here, but never authorize it without the provider verification below.
    if(claims.iss!==issuer || claims.aud!=='authenticated' || claims.role!=='authenticated' || claims.is_anonymous===true || typeof claims.sub!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claims.sub) || !Number.isSafeInteger(claims.exp)||claims.exp<=now || (claims.nbf!==undefined&&(!Number.isFinite(claims.nbf)||claims.nbf>now)))return json({error:'invalid_token'},401);
    // Only this fixed, configured issuer receives the token; redirects cannot forward it elsewhere.
    const r=await (env.SUPABASE_FETCH||fetch)(`${origin}/auth/v1/user`,{method:'GET',headers:{authorization,apikey:key},redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!r.ok)return json({error:r.status>=500?'auth_provider_unavailable':'invalid_token'},r.status>=500?503:401);
    const user=await r.json();
    // Only the provider-confirmed user record may establish verified account status.
    const confirmedAt=typeof user?.email_confirmed_at==='string'?Date.parse(user.email_confirmed_at):NaN;
    if(user?.id!==claims.sub||user.aud!=='authenticated'||user.is_anonymous!==false||!Number.isFinite(confirmedAt)||confirmedAt>Date.now()||claims.exp<=Date.now()/1000)return json({error:'invalid_token'},401);
    return json({subject:`${issuer}#${user.id}`,audience:'jusspay',expiresAt:claims.exp,...(claims.aal==='aal2'?{assurance:'aal2'}:{})});
  }catch{return json({error:'auth_provider_unavailable'},503);}
}};
