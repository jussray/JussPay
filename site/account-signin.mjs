// Account-only browser entry. No billing or payment provider access here.
export function accountSigninConfig(env) {
  if (env.SITE_ACCOUNT_SIGNIN_ENABLED !== 'true' || !env.AUTH ||
      ![undefined, 'supabase'].includes(env.SITE_AUTH_MODE)) return null;
  try {
    const u = new URL(env.SUPABASE_URL);
    const key = env.SUPABASE_PUBLISHABLE_KEY;
    if (u.origin !== env.SUPABASE_URL ||
        !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(u.origin) ||
        typeof key !== 'string' || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return null;
    const providers = [];
    if(env.SITE_GOOGLE_SIGNIN_ENABLED === 'true') providers.push('google');
    if(env.SITE_APPLE_SIGNIN_ENABLED === 'true') providers.push('apple');
    return {url: u.origin, key, ...(providers.length ? {providers} : {})};
  } catch { return null; }
}

export function accountRegistrationEnabled(env, config = accountSigninConfig(env)) {
  return Boolean(config) && env.SITE_PUBLIC_NAV_ENABLED === 'true' &&
    env.SITE_ACCOUNT_ACCESS_ENABLED !== 'true' && env.SITE_ACCOUNT_REGISTRATION_ENABLED === 'true';
}

const accountHtml = registrationEnabled => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>JussPay | Sign in</title><style>
:root{color-scheme:dark;font:16px/1.55 system-ui;background:#071c18;color:#f5f2e8}
body{margin:auto;max-width:34rem;padding:clamp(1rem,5vw,3rem)}
a{color:#f0d391}header{display:flex;align-items:center;justify-content:space-between}
h1{font-size:clamp(2rem,6vw,3rem);line-height:1.15}
section{background:#12332c;border:1px solid #476e5e;border-radius:18px;padding:1.5rem;margin:1.5rem 0}
label{display:block;margin:1rem 0}input,button{font:inherit;border-radius:9px;padding:.8rem;border:1px solid #698578}
input{display:block;box-sizing:border-box;width:100%;background:#091f1b;color:inherit}
button{background:#ead29a;color:#122c25;font-weight:650;cursor:pointer}
button:disabled{opacity:.55;cursor:not-allowed}
:focus-visible{outline:3px solid #e8d49a;outline-offset:4px}[hidden]{display:none!important}
</style><script src="/account.js" defer></script></head><body>
<header><a href="/">JussPay</a><span>Secure account</span></header>
<h1>Welcome to JussPay</h1>
<p id="status" role="status" aria-live="polite">Checking sign-in availability…</p>
<section id="auth"><h2>Sign in</h2>
<form id="login" action="/account" method="post">
<label>Email<input name="email" type="email" required autocomplete="username"></label>
<label>Password<input name="password" type="password" required autocomplete="current-password"></label>
<button id="signin" type="submit" disabled>Sign in</button>
</form><p><a href="/account/reset">Forgot password?</a></p>
${registrationEnabled ? '<p><a href="/create-account">Create account</a></p>' : ''}
<div id="social" hidden><button id="google" type="button" hidden disabled>Sign in with Google</button>
<button id="apple" type="button" hidden disabled>Sign in with Apple</button></div></section>
<section id="account" hidden><h2>Verified account</h2><p id="role"></p>
<button id="logout" type="button">Sign out</button></section>
<p>Payments and subscriptions are not available from this sign-in page.</p>
</body></html>`;

const SCRIPT = `'use strict';
const $=id=>document.getElementById(id);
let config=null,token=null,busy=false,expiryTimer=null,connectionEpoch=0,configPending=false;
const oauthKey='jusspay.oauth.pkce.v1';
const callback=new URL(location.href);
const callbackCode=callback.searchParams.get('code');
const callbackFailed=callback.searchParams.has('error')||callback.searchParams.has('error_code')||Boolean(callback.hash);
if(callback.search||callback.hash)history.replaceState(null,'',location.pathname);
function enabledProviders(){return ['google','apple'].filter(p=>Array.isArray(config?.providers)&&config.providers.includes(p));}
function encode(bytes){return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');}
const status=message=>{$('status').textContent=message;};
function clearSession(){
  clearTimeout(expiryTimer);expiryTimer=null;token=null;
  $('account').hidden=true;$('auth').hidden=false;$('role').textContent='';
}
function controls(value){
  busy=value;$('signin').disabled=value||!config;$('logout').disabled=value;
  const providers=enabledProviders();
  $('social').hidden=!providers.length;
  for(const p of ['google','apple']){$(p).hidden=!providers.includes(p);$(p).disabled=value||!providers.includes(p);}
}
async function providerLogout(value){
  if(!value||!config)return;
  try{await fetch(config.url+'/auth/v1/logout?scope=local',{method:'POST',
    headers:{apikey:config.key,authorization:'Bearer '+value},credentials:'omit',redirect:'error',cache:'no-store'});}catch{}
}
async function acceptSession(result,current){
    if(current!==connectionEpoch)return;
    if(typeof result.access_token!=='string'||result.access_token.length>8185||
      !/^[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$/.test(result.access_token))
      throw new Error('Sign-in could not be verified.');
    token=result.access_token;
    const verified=await fetch('/account/session',{headers:{authorization:'Bearer '+token},
      credentials:'omit',redirect:'error',cache:'no-store'});
    if(current!==connectionEpoch)return;
    if(verified.status===403)throw new Error('Additional account verification is required. Sign-in remains locked.');
    if(!verified.ok)throw new Error('Account verification unavailable. Please try again.');
    const identity=await verified.json();
    if(current!==connectionEpoch)return;
    if(identity.authenticated!==true||!['customer','founder'].includes(identity.role))
      throw new Error('Sign-in could not be verified.');
    if(!Number.isFinite(result.expires_in)||result.expires_in<=0)
      throw new Error('Invalid session expiration.');
    expiryTimer=setTimeout(()=>{clearSession();status('Session expired. Sign in again.');},
      Math.min(result.expires_in*1000,3600000));
    $('role').textContent=identity.role==='founder'?'Verified founder':'Verified customer';
    $('auth').hidden=true;$('account').hidden=false;status('Signed in successfully.');
}
async function exchangeOAuth(code,current){
  const raw=sessionStorage.getItem(oauthKey);
  sessionStorage.removeItem(oauthKey);
  const pending=JSON.parse(raw||'null');
  if(!pending||!enabledProviders().includes(pending.provider)||pending.origin!==config.url||
     typeof pending.verifier!=='string'||pending.verifier.length!==43||!Number.isFinite(pending.at)||
     Date.now()-pending.at>600000||Date.now()<pending.at)throw Error('Sign-in could not be verified. Start again.');
  const response=await fetch(config.url+'/auth/v1/token?grant_type=pkce',{
    method:'POST',headers:{apikey:config.key,'content-type':'application/json'},
    body:JSON.stringify({auth_code:code,code_verifier:pending.verifier}),
    credentials:'omit',redirect:'error',cache:'no-store'});
  if(!response.ok)throw Error('Sign-in could not be verified. Start again.');
  await acceptSession(await response.json(),current);
}
async function beginOAuth(provider){
  if(busy||token||!enabledProviders().includes(provider))return;
  const current=connectionEpoch;controls(true);status('Opening secure sign-in…');
  try{
    const verifier=encode(crypto.getRandomValues(new Uint8Array(32)));
    const challenge=encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
    if(current!==connectionEpoch)return;
    sessionStorage.setItem(oauthKey,JSON.stringify({provider,origin:config.url,verifier,at:Date.now()}));
    const url=new URL(config.url+'/auth/v1/authorize');
    url.search=new URLSearchParams({provider,redirect_to:location.origin+'/account',code_challenge:challenge,code_challenge_method:'s256'}).toString();
    location.assign(url.href);
  }catch{if(current!==connectionEpoch)return;try{sessionStorage.removeItem(oauthKey);}catch{}status('Sign-in unavailable. Please try again.');controls(false);}
}
for(const provider of ['google','apple'])$(provider).addEventListener('click',()=>beginOAuth(provider));
$('login').addEventListener('submit',async event=>{
  event.preventDefault();if(!config||busy||token)return;
  const current=connectionEpoch;const form=event.currentTarget;controls(true);status('Signing in…');
  try{
    const response=await fetch(config.url+'/auth/v1/token?grant_type=password',{
      method:'POST',headers:{apikey:config.key,'content-type':'application/json'},
      body:JSON.stringify({email:form.elements.email.value.trim(),password:form.elements.password.value}),
      credentials:'omit',redirect:'error',cache:'no-store'});
    if(!response.ok)throw new Error('Sign-in failed. Check your credentials and email confirmation.');
    const result=await response.json();
    await acceptSession(result,current);
  }catch(error){if(current!==connectionEpoch)return;const previous=token;clearSession();void providerLogout(previous);
    status(error instanceof Error&&/^(Sign-in failed|Sign-in could|Additional account|Account verification|Invalid session)/.test(error.message)?error.message:'Sign-in unavailable. Please try again.');
  }finally{if(current===connectionEpoch){form.elements.password.value='';controls(false);}}
});
$('logout').addEventListener('click',async()=>{
  if(busy)return;const current=connectionEpoch;controls(true);const previous=token;clearSession();
  await providerLogout(previous);if(current===connectionEpoch){status('Signed out.');controls(false);}
});
async function recoverConfig(initial=false){
  if(config||configPending)return;
  const current=connectionEpoch;configPending=true;
  try{
    const response=await fetch('/account/config',{credentials:'omit',redirect:'error',cache:'no-store'});
    if(!response.ok)throw new Error();
    const value=await response.json();
    if(current!==connectionEpoch)return;
    if(!/^https:\\/\\/[a-z0-9-]+\\.supabase\\.co$/.test(value.url)||
       !/^sb_publishable_[A-Za-z0-9_-]+$/.test(value.key))throw new Error();
    config=value;
    if(initial&&callbackFailed){sessionStorage.removeItem(oauthKey);status('Sign-in could not be verified. Start again.');controls(false);return;}
    if(initial&&callbackCode){
      controls(true);status('Verifying account…');
      try{await exchangeOAuth(callbackCode,current);}
      catch(error){if(current!==connectionEpoch)return;const previous=token;clearSession();void providerLogout(previous);status(error instanceof Error&&/^(Sign-in could|Additional account|Account verification|Invalid session)/.test(error.message)?error.message:'Sign-in could not be verified. Start again.');}
      finally{if(current===connectionEpoch)controls(false);}
    }else{status('Sign in to continue.');controls(false);}
  }catch{if(current===connectionEpoch){status('Sign-in is temporarily unavailable.');controls(false);}}
  finally{if(current===connectionEpoch)configPending=false;}
}
window.addEventListener('offline',()=>{
  connectionEpoch++;configPending=false;config=null;clearSession();controls(false);
  if($('login').elements?.password)$('login').elements.password.value='';
  status('Connection lost. Sign-in requires an internet connection.');
});
window.addEventListener('online',()=>{void recoverConfig();});
void recoverConfig(true);`;

export function serveAccountSignin(request,env,baseHeaders) {
  const url=new URL(request.url),path=url.pathname;
  const headers=new Headers(baseHeaders);
  headers.set('x-robots-tag','noindex');
  headers.set('cache-control','no-store');
  headers.set('referrer-policy','no-referrer');
  const config=accountSigninConfig(env);
  if(url.search){
    const params=url.searchParams;
    const allowed=new Set(['code','sb_flow_id','error','error_code','error_description']);
    const keys=[...params.keys()];
    const hasCode=params.has('code'),hasError=params.has('error')||params.has('error_code');
    if(path!=='/account'||!config?.providers?.length||hasCode===hasError||
      keys.some(k=>!allowed.has(k)||params.getAll(k).length!==1||!params.get(k)||params.get(k).length>2048))
      return new Response('Not Found',{status:404,headers});
  }
  if(!['GET','HEAD'].includes(request.method)){
    headers.set('allow','GET, HEAD');return new Response(null,{status:405,headers});
  }
  if(!config)return new Response(request.method==='HEAD'?null:'Sign-in unavailable',{status:503,headers});
  headers.set('content-security-policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self' "+config.url+"; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
  let body;
  if(path==='/account/config'){body=JSON.stringify(config);headers.set('content-type','application/json');}
  else if(path==='/account.js'){body=SCRIPT;headers.set('content-type','text/javascript; charset=utf-8');}
  else{body=accountHtml(accountRegistrationEnabled(env,config));headers.set('content-type','text/html; charset=utf-8');}
  return new Response(request.method==='HEAD'?null:body,{headers});
}
