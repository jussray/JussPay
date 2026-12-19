import {handleBilling,publicAuthConfig,accessMode,accessAuthorization} from './billing.mjs';
import {FULL_SCENE_CSS} from './scenery-fit.mjs';
import {PRODUCTION_RESPONSIVE_CSS} from './responsive-polish.mjs';
import {attachPublicReleaseWitness, BODY_HEADER, COMMIT_HEADER} from './public-release-witness.mjs';
import {accountSigninConfig,serveAccountSignin} from './account-signin.mjs';
import {serveAccountReset} from './account-reset.mjs';
import {servePublicNavigation,publicNavigationEnabled,NAV_FRAGMENT} from './public-navigation.mjs';
// JussPay public presentation only. Never proxy checkout or private APIs.
const HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'cache-control': 'no-store'
});

// A session probe returns only a role, never account, billing or merchant data.
const sessionJson=(body,status=200,extra={})=>Response.json(body,{status,headers:{
  'cache-control':'private, no-store','vary':'Authorization, Cf-Access-Jwt-Assertion',
  'x-content-type-options':'nosniff',...extra
}});
async function accountSession(request,env){
  if(request.method!=='GET')return sessionJson({error:'method_not_allowed'},405,{allow:'GET'});
  const authorization=(accessMode(env)||env.SITE_ACCOUNT_ACCESS_ENABLED==='true')?accessAuthorization(request):request.headers.get('authorization');
  if(!authorization?.startsWith('Bearer ')||authorization.length>8192||!authorization.slice(7).trim())return sessionJson({error:'authentication_required'},401);
  if(!env.AUTH)return sessionJson({error:'authentication_unavailable'},503);
  try{
    const r=await env.AUTH.fetch(new Request('https://auth.internal/verify',{
      method:'POST',headers:{authorization,'content-type':'application/json'},
      body:JSON.stringify({audience:'jusspay'})
    }));
    if(!r.ok)return sessionJson({error:r.status>=500?'authentication_unavailable':'authentication_required'},r.status>=500?503:401);
    const identity=await r.json();
    if(typeof identity?.subject!=='string'||!identity.subject.length||identity.subject.length>200||identity.audience!=='jusspay'||!Number.isFinite(identity.expiresAt)||identity.expiresAt<=Date.now()/1000)return sessionJson({error:'authentication_required'},401);
    // Only an operator-configured, issuer-qualified immutable subject can be founder.
    const founder=typeof env.FOUNDER_SUBJECT==='string'&&env.FOUNDER_SUBJECT.length>0&&identity.subject===env.FOUNDER_SUBJECT;
    if(founder&&identity.assurance!=='aal2')return sessionJson({error:'mfa_required'},403);
    return sessionJson({authenticated:true,role:founder?'founder':'customer'});
  }catch{return sessionJson({error:'authentication_unavailable'},503);}
}

async function accessAccount(request,env){
  if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405,headers:{allow:'GET, HEAD'}});
  const verified=await accountSession(new Request(request.url,{method:'GET',headers:request.headers}),env);
  if(!verified.ok)return new Response(request.method==='HEAD'?null:'Verified Cloudflare account required.',{status:verified.status,headers:{...HEADERS,'x-robots-tag':'noindex'}});
  const identity=await verified.json();
  const role=identity.role==='founder'?'Founder':'Customer';
  const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>JussPay | Verified account</title><style>body{background:#071c18;color:#f5f2e8;font:16px/1.6 system-ui;margin:auto;max-width:42rem;padding:clamp(24px,6vw,64px)}section{background:#12332c;border:1px solid #c6a15b;border-radius:24px;padding:24px}a{color:#ffe5a2}</style></head><body><header><a href="/">JussPay</a></header><h1>Verified account</h1><section><p>Role: '+role+'</p><p>Billing activation is not available through this account page yet.</p><a href="/cdn-cgi/access/logout">Sign out</a></section></body></html>';
  return new Response(request.method==='HEAD'?null:html,{headers:{...HEADERS,'content-type':'text/html; charset=utf-8','x-robots-tag':'noindex','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"}});
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if(path==='/payout-check'||path==='/payout-check.js'){
      const headers=new Headers({
        ...HEADERS,
        'cache-control':'no-store',
        'x-robots-tag':'noindex',
        'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
      });
      if(!['GET','HEAD'].includes(request.method)){
        headers.set('allow','GET, HEAD');
        return new Response(null,{status:405,headers});
      }
      const script=path.endsWith('.js');
      const assetPath=script?'/payout-check.mjs':'/payout-check-screen.data';
      const asset=await env.ASSETS.fetch(new Request(new URL(assetPath,request.url),{method:'GET'}));
      if(!asset.ok)return new Response(null,{status:asset.status===404?404:503,headers});
      headers.set('content-type',script?'text/javascript; charset=utf-8':'text/html; charset=utf-8');
      return new Response(request.method==='HEAD'?null:asset.body,{headers});
    }
    const navigation=servePublicNavigation(request,env,HEADERS);
    if(navigation)return navigation;
    if(path==='/account/session')return accountSession(request,env);
    if(env.SITE_ACCOUNT_ACCESS_ENABLED==='true'){
      if(path==='/account')return accessAccount(request,env);
      if(path.startsWith('/api/account/'))return new Response('Not Found',{status:404,headers:HEADERS});
    }
    const enabled=env.SITE_BILLING_MODE==='sandbox'&&Boolean(env.BILLING_API)&&[undefined,'supabase','cloudflare-access'].includes(env.SITE_AUTH_MODE);
    if(path.startsWith('/api/account/'))return handleBilling(request,env);
    const signinEnabled=env.SITE_ACCOUNT_SIGNIN_ENABLED==='true';
    if(signinEnabled&&['/account','/account.js','/account/config'].includes(path))return serveAccountSignin(request,env,HEADERS);
    if(signinEnabled&&['/account/reset','/account/reset.js'].includes(path))return serveAccountReset(request,env,HEADERS);
    if(enabled&&['/account','/account.js'].includes(path)){
      if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405,headers:{allow:'GET, HEAD'}});
      const access=accessMode(env), config=publicAuthConfig(env);
      const assetPath=access?(path==='/account'?'/account-access.html':'/account-access.js'):(path==='/account'?'/account.html':'/account.js');
      const asset=await env.ASSETS.fetch(new Request(new URL(assetPath,request.url)));
      const headers=new Headers(asset.headers);
      for(const [key,value] of Object.entries(HEADERS))headers.set(key,value);
      headers.set('cache-control','no-store');headers.set('x-robots-tag','noindex');
      headers.set('content-type',path==='/account'?'text/html; charset=utf-8':'text/javascript; charset=utf-8');
      headers.set('content-security-policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'"+(config?' '+config.url:'')+"; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
      return new Response(request.method==='HEAD'?null:asset.body,{status:asset.status,headers});
    }
    if (path === '/llms.txt' || path === '/sitemap.xml') {
      if (request.method !== 'GET' && request.method !== 'HEAD')
        return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
      const asset = await env.ASSETS.fetch(new Request(new URL(path, request.url), { method: 'GET' }));
      const headers = new Headers(asset.headers);
      for (const [key, value] of Object.entries(HEADERS)) headers.set(key, value);
      headers.set('content-type', path === '/llms.txt' ? 'text/plain; charset=utf-8' : 'application/xml; charset=utf-8');
      return new Response(request.method === 'HEAD' ? null : asset.body, { status: asset.status, headers });
    }
    if (path !== '/' && path !== '/index.html')
      return new Response('Not Found', { status: 404, headers: HEADERS });
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
    const indexUrl = new URL('/index.html', request.url);
    const asset = await env.ASSETS.fetch(new Request(indexUrl, { method: 'GET' }));
    const headers = new Headers(asset.headers);
    for (const [key, value] of Object.entries(HEADERS)) headers.set(key, value);
    headers.set('content-type', 'text/html; charset=utf-8');
    headers.delete(COMMIT_HEADER);
    headers.delete(BODY_HEADER);
    const response = new Response(request.method === 'HEAD' ? null : asset.body, {
      status: asset.status,
      headers
    });
    if(request.method==='GET'&&response.ok&&typeof HTMLRewriter!=='undefined'){
      // Preserve the live primary-style suffix before applying the separately reviewed fit.
      let primaryStyleSeen=false;
      const writer=new HTMLRewriter().on('head > style',{element(el){
        if(!primaryStyleSeen){primaryStyleSeen=true;el.append(PRODUCTION_RESPONSIVE_CSS,{html:true});}
      }}).on('head',{element(el){
        el.append('<style id="full-scene-viewport-fit">'+FULL_SCENE_CSS+'</style>',{html:true});
        if(publicNavigationEnabled(env))el.append(NAV_FRAGMENT,{html:true});
      }});
      if(!publicNavigationEnabled(env)&&(env.SITE_ACCOUNT_ACCESS_ENABLED==='true'||accountSigninConfig(env)))writer.on('body',{element(el){
        el.append('<a href="/account" style="position:fixed;z-index:9999;bottom:16px;right:16px;padding:12px 18px;background:#102b26;color:#ffe5a2;border:1px solid #c6a15b;border-radius:24px;font:600 14px system-ui;text-decoration:none">Sign in</a>',{html:true});
      }});
      else if(!publicNavigationEnabled(env)&&enabled&&!signinEnabled)writer.on('body',{element(el){
        el.append('<a href="/account" style="position:fixed;z-index:9999;bottom:16px;right:16px;padding:12px 18px;background:#102b26;color:#ffe5a2;border:1px solid #c6a15b;border-radius:24px;font:600 14px system-ui;text-decoration:none">Account &amp; billing (sandbox)</a>',{html:true});
      }});
      const rendered = writer.transform(response);
      return path === '/' ? attachPublicReleaseWitness(rendered, env.PUBLIC_RELEASE_SHA) : rendered;
    }
    return response;
  }
};
