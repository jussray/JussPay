// Isolated sandbox-only adapter; no production AUTH binding or issuer fallback.
import auth from './auth-supabase.mjs';
const json=(value,status)=>Response.json(value,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
const origin=x=>typeof x==='string'&&/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(x);
export default {async fetch(request,env){
 try{
  const u=new URL(request.url);
  if(u.pathname!=='/verify'||u.search||request.method!=='POST')return json({error:'not_found'},404);
  const sandbox=env.SANDBOX_SUPABASE_URL,key=env.SANDBOX_SUPABASE_PUBLISHABLE_KEY;
  let forbidden;try{forbidden=JSON.parse(env.SANDBOX_PRODUCTION_SUPABASE_ORIGINS||'null');}catch{}
  // The reviewed issuer list is deployment-owned, not caller-provided.
  // Presence of config does not substitute for provider isolation verification.
  if(env.SANDBOX_SUPABASE_IDENTITY_APPROVED!=='true'||!origin(sandbox)||
     typeof key!=='string'||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)||
     !Array.isArray(forbidden)||!forbidden.length||!forbidden.every(origin)||forbidden.includes(sandbox))
   return json({error:'sandbox_identity_not_configured'},503);
  const authHeader=request.headers.get('authorization')||'';
  if(!authHeader.startsWith('Bearer ')||authHeader.length>8192)return json({error:'invalid_token'},401);
  let claims;try{
   const parts=authHeader.slice(7).split('.');
   if(parts.length!==3||parts.some(p=>!p||!/^[A-Za-z0-9_-]+$/.test(p)))throw Error();
   claims=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(parts[1].replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))));
  }catch{return json({error:'invalid_token'},401);}
  // Unverified claims select only a denial; existing auth verifies the token
  // against the exact configured provider and independently checks its account.
  if(claims?.iss!==sandbox+'/auth/v1')return json({error:'invalid_token'},401);
  return auth.fetch(request,{SUPABASE_URL:sandbox,SUPABASE_API_KEY:key,
    ...(typeof env.SUPABASE_FETCH==='function'?{SUPABASE_FETCH:env.SUPABASE_FETCH}:{})});
 }catch{return json({error:'sandbox_identity_unavailable'},503);}
}};
