// Server-only authorization transaction helpers. Do not expose their return
// values directly to clients. The route must bind browserBinding to an HttpOnly,
// Secure, short-lived cookie and issue its own independently verified session.
import {verifyAppleIdentity} from './auth-apple.mjs';
const ORIGIN='https://appleid.apple.com';
const CALLBACK='https://jusspay.jussco.company/account/apple/callback';
const deny=()=>({ok:false});
const now=()=>Math.floor(Date.now()/1000);
const random=()=>btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))),n=>n.toString(16).padStart(2,'0')).join('');
const opaque=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v);
function configured(e){
 return e.APPLE_SIGNIN_ENABLED==='true'&&e.APPLE_AUTH_DB&&
 typeof e.APPLE_SERVICES_ID==='string'&&/^[A-Za-z0-9.-]{1,255}$/.test(e.APPLE_SERVICES_ID)&&
 typeof e.APPLE_CLIENT_SECRET==='string'&&e.APPLE_CLIENT_SECRET.length>0&&e.APPLE_CLIENT_SECRET.length<=8192&&
 e.APPLE_REDIRECT_URI===CALLBACK;
}
export async function beginAppleAuthorization(env={}){
 if(!configured(env))return deny();
 try{
  const state=random(),nonce=random(),browserBinding=random(),expiresAt=now()+300;
  // Expired transactions may be removed; no account, billing or identity data is touched.
  await env.APPLE_AUTH_DB.prepare('DELETE FROM apple_auth_transactions WHERE expires_at <= ?').bind(now()).run();
  await env.APPLE_AUTH_DB.prepare('INSERT INTO apple_auth_transactions (state_hash,browser_hash,nonce,expires_at) VALUES (?,?,?,?)').bind(await hash(state),await hash(browserBinding),nonce,expiresAt).run();
  const url=new URL(ORIGIN+'/auth/authorize');
  url.search=new URLSearchParams({client_id:env.APPLE_SERVICES_ID,redirect_uri:CALLBACK,response_type:'code',response_mode:'form_post',state,nonce}).toString();
  return {ok:true,authorizationUrl:url.href,browserBinding,expiresAt};
 }catch{return deny();}
}
export async function completeAppleAuthorization(input={},env={}){
 if(!configured(env)||!input||!opaque(input.state)||!opaque(input.browserBinding)||
 typeof input.code!=='string'||!input.code.length||input.code.length>2048)return deny();
 try{
  // A single atomic SQL statement consumes the state only for the bound browser.
  // Even a failed exchange cannot be replayed; the user must start a fresh flow.
  const record=await env.APPLE_AUTH_DB.prepare('DELETE FROM apple_auth_transactions WHERE state_hash = ? AND browser_hash = ? AND expires_at > ? RETURNING nonce').bind(await hash(input.state),await hash(input.browserBinding),now()).first();
  if(!record?.nonce)return deny();
  const body=new URLSearchParams({client_id:env.APPLE_SERVICES_ID,client_secret:env.APPLE_CLIENT_SECRET,code:input.code,grant_type:'authorization_code',redirect_uri:CALLBACK});
  const r=await (env.APPLE_TOKEN_FETCH||fetch)(ORIGIN+'/auth/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body,redirect:'error',signal:AbortSignal.timeout(5000)});
  if(!r.ok)return deny();
  const data=await r.json();
  return await verifyAppleIdentity(data.id_token,record.nonce,env);
 }catch{return deny();}
}
