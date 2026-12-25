import {accountRegistrationEnabled,accountSigninConfig} from './account-signin.mjs';
export const publicNavigationEnabled=env=>env.SITE_PUBLIC_NAV_ENABLED==='true';
export const NAV_FRAGMENT='<script src="/public-nav.js" defer></script>';
const NAV_SCRIPT=String.raw`'use strict';
document.addEventListener('click',event=>{
 const button=event.target?.closest?.('button');
 if(!button)return;
 const info={'Explore JussPay':'/explore','Pricing':'/pricing','Solutions':'/solutions','Support':'/support'};
 let destination;
 if(button.hasAttribute('data-enter')){
  const label=button.textContent.trim().toLowerCase();
  if(label==='sign in')destination='/sign-in';
  else if(label==='create account')destination='/create-account';
 }else if(Object.hasOwn(info,button.dataset.info))destination=info[button.dataset.info];
 if(!destination)return;
 event.preventDefault();event.stopImmediatePropagation();location.assign(destination);
},true);`;
const pages={
 '/explore':['Explore JussPay','JussPay is the payment infrastructure for the Juss &amp; Co. ecosystem.','Explore account services, product solutions and pricing. Account dashboards and financial activity require verified access.','<a href="/solutions">Solutions</a> · <a href="/pricing">Pricing</a> · <a href="/sign-in">Sign in</a>'],
 '/pricing':['Pricing','Subscription pricing','Eligible software offers may include an introductory period. Final pricing, renewal terms and any taxes must be verified against the approved catalog. No purchasable plan is represented as available on this page.','<a href="/solutions">Explore solutions</a> · <a href="/support">Support</a>'],
 '/solutions':['Solutions','Payment and commerce infrastructure','JussPay is designed to connect account identity, product entitlements, billing, receipts and commerce. Availability varies by product; payment and settlement capabilities require independent provider approval.','<a href="/explore">Explore JussPay</a> · <a href="/pricing">Pricing</a>'],
 '/support':['Support','Account help','Account sign-in and password recovery are not currently configured. Never send passwords, payment details or verification codes to support. A public support ticket channel has not yet been configured.','<a href="/explore">Explore JussPay</a> · <a href="/pricing">Pricing</a>']
};
// Account-help links must agree with the configured route capability. Access
// mode has its own identity boundary; never advertise Supabase recovery there.
function supportPage(env) {
 const config=accountSigninConfig(env);
 const access=env.SITE_ACCOUNT_ACCESS_ENABLED==='true';
 const safety=' Never send passwords, payment details or verification codes to support. A public support ticket channel has not yet been configured.';
 if(access&&env.AUTH)return ['Support','Account help','Use the configured sign-in if you have verified access. Password recovery is not provided here.'+safety,'<a href="/sign-in">Sign in</a> · <a href="/explore">Explore JussPay</a>'];
 if(config&&!access)return ['Support','Account help','If eligible, use the configured account sign-in or password recovery. Account access requires independent identity verification.'+safety,'<a href="/sign-in">Sign in</a> · <a href="/account/reset">Password recovery</a>'];
 return pages['/support'];
}
function page(title,heading,copy,links,extra=''){
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>JussPay | '+title+'</title><style>:root{color-scheme:dark;font:16px/1.6 system-ui;background:#071c18;color:#f5f2e8}body{max-width:45rem;margin:auto;padding:clamp(1rem,5vw,3rem)}a{color:#f0d391}section,form{background:#12332c;border:1px solid #698578;padding:1.5rem;border-radius:18px}label{display:block;margin:1rem 0}input,button{font:inherit;padding:.8rem;border-radius:8px}input{box-sizing:border-box;width:100%;display:block;background:#091f1b;color:inherit;border:1px solid #698578}button{background:#ead29a;color:#122c25}button:disabled{opacity:.55}:focus-visible{outline:3px solid #ead29a;outline-offset:4px}</style>'+extra+'</head><body><header><a href="/">JussPay home</a></header><main><h1>'+title+'</h1><section><h2>'+heading+'</h2><p>'+copy+'</p><p>'+links+'</p></section></main></body></html>';
}
const SIGNUP_FORM='<form id="registration" method="post" action="/create-account"><label>Email<input type="email" name="email" required autocomplete="email" maxlength="254"></label><label>Password<input name="password" type="password" required autocomplete="new-password" minlength="12" maxlength="128"></label><button id="submit" disabled>Create account</button></form><p id="status" role="status" aria-live="polite">Checking registration availability…</p><a href="/sign-in">Already registered? Sign in</a>';
const SIGNUP_SCRIPT=String.raw`'use strict';
const form=document.getElementById('registration'),submit=document.getElementById('submit'),status=document.getElementById('status');
let config=null,busy=false;
form.addEventListener('submit',async event=>{
 event.preventDefault();if(!config||busy)return;
 const email=form.elements.email.value.trim(),password=form.elements.password.value;
 if(!email||password.length<12||password.length>128)return;
 busy=true;submit.disabled=true;status.textContent='Submitting registration…';
 try{
  const response=await fetch(config.url+'/auth/v1/signup',{method:'POST',headers:{apikey:config.key,'content-type':'application/json'},body:JSON.stringify({email,password}),credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});
  if(!response.ok)throw Error();
  const data=await response.json();
  if(!data||typeof data!=='object'||data.access_token||data.refresh_token||data.session){
   // Never adopt a session from signup, even if provider confirmation is misconfigured.
   if(typeof data?.access_token==='string'&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(data.access_token)&&data.access_token.length<=8185){
    try{await fetch(config.url+'/auth/v1/logout?scope=local',{method:'POST',headers:{apikey:config.key,authorization:'Bearer '+data.access_token},credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});}catch{}
   }
   config=null;throw Error();
  }
  status.textContent='If registration is eligible, check your email for confirmation, then return to sign in.';
 }catch{status.textContent='Registration could not be completed. Please try again later.';}
 finally{form.elements.password.value='';busy=false;submit.disabled=!config;}
});
(async()=>{
 try{
  const response=await fetch('/create-account/config',{credentials:'omit',redirect:'error',cache:'no-store'});
  if(!response.ok)throw Error();
  const value=await response.json();
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(value.url)||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(value.key))throw Error();
  config=value;submit.disabled=false;status.textContent='Create an account and confirm your email before signing in.';
 }catch{status.textContent='Registration is temporarily unavailable.';}
})();`;
export function servePublicNavigation(request,env,baseHeaders){
 if(!publicNavigationEnabled(env))return null;
 const url=new URL(request.url),path=url.pathname;
 if(!Object.hasOwn(pages,path)&&!['/public-nav.js','/sign-in','/create-account','/create-account.js','/create-account/config'].includes(path))return null;
 const headers=new Headers(baseHeaders);
 headers.set('cache-control','no-store');headers.set('referrer-policy','no-referrer');
 const response=(body,status=200,type='text/html; charset=utf-8')=>{
  headers.set('content-type',type);
  return new Response(request.method==='HEAD'?null:body,{status,headers});
 };
 if(url.search)return response('Not Found',404,'text/plain; charset=utf-8');
 if(!['GET','HEAD'].includes(request.method)){headers.set('allow','GET, HEAD');return response(null,405);}
 headers.set('content-security-policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
 if(path==='/support')return response(page(...supportPage(env)));
 if(Object.hasOwn(pages,path))return response(page(...pages[path]));
 if(path==='/public-nav.js')return response(NAV_SCRIPT,200,'text/javascript; charset=utf-8');
 headers.set('x-robots-tag','noindex');
 const config=accountSigninConfig(env);
 if(path==='/sign-in'){
  if(config||(env.SITE_ACCOUNT_ACCESS_ENABLED==='true'&&env.AUTH)){
   headers.set('location','/account');return response(null,302);
  }
  return response(page('Sign in','Temporarily unavailable','The verified identity provider is not configured. No account access is granted.','<a href="/support">Support</a>'),503);
 }
 if(!accountRegistrationEnabled(env,config)){
  if(path==='/create-account')return response(page('Create account','Registration unavailable','Verified account registration is not currently configured.','<a href="/sign-in">Sign in</a> · <a href="/support">Support</a>'),503);
  return response('Registration unavailable',503,'text/plain; charset=utf-8');
 }
 headers.set('content-security-policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self' "+config.url+"; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
 if(path==='/create-account/config')return response(JSON.stringify({url:config.url,key:config.key}),200,'application/json');
 if(path==='/create-account.js')return response(SIGNUP_SCRIPT,200,'text/javascript; charset=utf-8');
 return response(page('Create account','Register a verified account','Email confirmation is required. Registration never grants founder privileges.',SIGNUP_FORM,'<script src="/create-account.js" defer></script>'));
}
