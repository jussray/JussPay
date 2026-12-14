import {accountSigninConfig} from './account-signin.mjs';

// Recovery sessions never enter the account or billing interface.
const HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>JussPay | Reset password</title><style>:root{color-scheme:dark;font:16px/1.6 system-ui;background:#071c18;color:#f5f2e8}body{max-width:34rem;margin:auto;padding:2rem}a{color:#f0d391}form{padding:1.5rem;background:#12332c;border:1px solid #476e5e;border-radius:18px}label{display:block;margin:1rem 0}input,button{font:inherit;padding:.7rem;border-radius:8px;border:1px solid #698578}input{display:block;width:100%;box-sizing:border-box;background:#091f1b;color:inherit}button{background:#ead29a;color:#122c25}button:disabled{opacity:.5}[hidden]{display:none!important}</style><script src="/account/reset.js" defer></script></head><body><a href="/account">Back to sign in</a><h1>Reset password</h1><p id="status" role="status" aria-live="polite">Checking recovery availability…</p><form id="request" method="post" action="/account/reset"><label>Email<input name="email" type="email" autocomplete="email" required></label><button id="send" disabled>Send reset link</button><p>Open the link in the same browser within 30 minutes.</p></form><form id="change" method="post" action="/account/reset" hidden><label>New password<input name="password" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></label><label>Confirm password<input name="confirm" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></label><button id="save" disabled>Update password</button></form></body></html>';

const SCRIPT = String.raw`'use strict';
const $=id=>document.getElementById(id);
const status=value=>{$('status').textContent=value;};
const storageKey='jusspay-recovery-v1';
let config=null,recoveryToken=null,expiresAt=0,busy=false;
const callback=new URL(location.href);
const authCode=callback.searchParams.get('code');
const callbackError=callback.searchParams.has('error')||callback.searchParams.has('error_code');
history.replaceState(null,'','/account/reset');
function encode(bytes){return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function clearPending(){try{localStorage.removeItem(storageKey);}catch{}}
function pending(){try{return JSON.parse(localStorage.getItem(storageKey)||'null');}catch{return null;}}
function validToken(value){return typeof value==='string'&&value.length<=8185&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);}
async function provider(path,method,body,token){
  const headers={apikey:config.key,'content-type':'application/json'};
  if(token)headers.authorization='Bearer '+token;
  return fetch(config.url+'/auth/v1/'+path,{method,headers,body:JSON.stringify(body),
    credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});
}
async function endRecovery(){const token=recoveryToken;recoveryToken=null;expiresAt=0;
  if(token)try{await provider('logout?scope=local','POST',{},token);}catch{}
}
$('request').addEventListener('submit',async event=>{
  event.preventDefault();if(!config||busy||recoveryToken)return;
  const email=event.currentTarget.elements.email.value.trim().toLowerCase();
  if(!email)return;
  busy=true;$('send').disabled=true;
  try{
    const existing=pending();
    if(existing&&Date.now()-existing.createdAt<60000)throw Error('cooldown');
    const verifier=encode(crypto.getRandomValues(new Uint8Array(32)));
    const challenge=encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
    localStorage.setItem(storageKey,JSON.stringify({verifier,email,createdAt:Date.now()}));
    const response=await provider('recover?redirect_to='+encodeURIComponent(location.origin+'/account/reset'),'POST',
      {email,code_challenge:challenge,code_challenge_method:'s256'});
    if(!response.ok)throw Error('request_failed');
    status('If the account is eligible, a reset link will arrive. Open it in this browser.');
  }catch(error){if(error.message!=='cooldown')clearPending();
    status(error.message==='cooldown'?'Please wait before requesting another link.':'Unable to request recovery. Please try again.');}
  finally{busy=false;$('send').disabled=false;}
});
$('change').addEventListener('submit',async event=>{
  event.preventDefault();if(busy||!recoveryToken)return;
  const form=event.currentTarget;
  if(Date.now()>=expiresAt){await endRecovery();$('change').hidden=true;$('request').hidden=false;status('Recovery expired. Request a new link.');return;}
  if(form.elements.password.value!==form.elements.confirm.value){status('Passwords do not match.');return;}
  busy=true;$('save').disabled=true;
  try{
    const response=await provider('user','PUT',{password:form.elements.password.value},recoveryToken);
    if(!response.ok)throw Error('update_failed');
    await endRecovery();$('change').hidden=true;status('Password updated. Return to sign in.');
  }catch{status('Password was not updated. Check requirements or request a new link.');}
  finally{form.reset();busy=false;$('save').disabled=!recoveryToken;}
});
(async()=>{
  try{
    const response=await fetch('/account/config',{credentials:'omit',redirect:'error',cache:'no-store'});
    if(!response.ok)throw Error();
    const value=await response.json();
    if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(value.url)||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(value.key))throw Error();
    config=value;$('send').disabled=false;
    if(callbackError){clearPending();status('Recovery link unavailable. Request a new link.');return;}
    if(!authCode){status('Request a password reset link.');return;}
    const saved=pending();clearPending();
    if(!saved||typeof saved.verifier!=='string'||!Number.isFinite(saved.createdAt)||Date.now()-saved.createdAt>1800000||Date.now()<saved.createdAt||typeof saved.email!=='string')throw Error();
    const exchange=await provider('token?grant_type=pkce','POST',{auth_code:authCode,code_verifier:saved.verifier});
    if(!exchange.ok)throw Error();
    const result=await exchange.json();
    if(!validToken(result.access_token)||!Number.isFinite(result.expires_in)||result.expires_in<=0)throw Error();
    recoveryToken=result.access_token;
    const userResponse=await fetch(config.url+'/auth/v1/user',{headers:{apikey:config.key,authorization:'Bearer '+recoveryToken},credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});
    if(!userResponse.ok)throw Error();
    const user=await userResponse.json();
    if(user.is_anonymous!==false||!user.email_confirmed_at||typeof user.email!=='string'||user.email.toLowerCase()!==saved.email)throw Error();
    expiresAt=Date.now()+Math.min(result.expires_in*1000,300000);
    $('request').hidden=true;$('change').hidden=false;$('save').disabled=false;
    status('Recovery verified. Choose a new password.');
  }catch{await endRecovery();status(config?'Recovery unavailable. Request a new link.':'Recovery is temporarily unavailable.');}
})();`;

export function serveAccountReset(request,env,baseHeaders){
  const url=new URL(request.url),headers=new Headers(baseHeaders);
  headers.set('referrer-policy','no-referrer');headers.set('x-robots-tag','noindex');
  headers.set('cache-control','no-store');
  if(!['GET','HEAD'].includes(request.method)){headers.set('allow','GET, HEAD');return new Response(null,{status:405,headers});}
  const allowed=new Set(['code','sb_flow_id','error','error_code','error_description']);
  if((url.pathname!=='/account/reset'&&url.search)||[...url.searchParams].some(([key,value])=>!allowed.has(key)||value.length>2048||url.searchParams.getAll(key).length!==1))
    return new Response('Not Found',{status:404,headers});
  const config=accountSigninConfig(env);
  if(!config)return new Response(request.method==='HEAD'?null:'Recovery unavailable',{status:503,headers});
  headers.set('content-security-policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self' "+config.url+"; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
  const script=url.pathname==='/account/reset.js';
  headers.set('content-type',script?'text/javascript; charset=utf-8':'text/html; charset=utf-8');
  return new Response(request.method==='HEAD'?null:script?SCRIPT:HTML,{headers});
}
