import {handleBilling,publicAuthConfig} from './billing.mjs';
// JussPay public presentation only. Never proxy checkout or private APIs.
const HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'cache-control': 'public, max-age=300'
});

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    const enabled=env.SITE_BILLING_MODE==='sandbox'&&Boolean(env.BILLING_API);
    if(path.startsWith('/api/account/'))return handleBilling(request,env);
    if(enabled&&['/account','/account.js'].includes(path)){
      if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405,headers:{allow:'GET, HEAD'}});
      const config=publicAuthConfig(env), asset=await env.ASSETS.fetch(new Request(new URL(path==='/account'?'/account.html':'/account.js',request.url)));
      const headers=new Headers(asset.headers);
      for(const [key,value] of Object.entries(HEADERS))headers.set(key,value);
      headers.set('cache-control','no-store');headers.set('x-robots-tag','noindex');
      headers.set('content-type',path==='/account'?'text/html; charset=utf-8':'text/javascript; charset=utf-8');
      headers.set('content-security-policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'"+(config?' '+config.url:'')+"; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
      return new Response(request.method==='HEAD'?null:asset.body,{status:asset.status,headers});
    }
    if (path !== '/' && path !== '/index.html')
      return new Response('Not Found', { status: 404, headers: { 'cache-control': 'no-store' } });
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
    const indexUrl = new URL('/index.html', request.url);
    const asset = await env.ASSETS.fetch(new Request(indexUrl, { method: 'GET' }));
    const headers = new Headers(asset.headers);
    for (const [key, value] of Object.entries(HEADERS)) headers.set(key, value);
    headers.set('content-type', 'text/html; charset=utf-8');
    const response = new Response(request.method === 'HEAD' ? null : asset.body, {
      status: asset.status,
      headers
    });
    if(enabled&&request.method==='GET'&&response.ok&&typeof HTMLRewriter!=='undefined')return new HTMLRewriter().on('body',{element(el){el.append('<a href="/account" style="position:fixed;z-index:9999;bottom:16px;right:16px;padding:12px 18px;background:#102b26;color:#ffe5a2;border:1px solid #c6a15b;border-radius:24px;font:600 14px system-ui;text-decoration:none">Account &amp; billing (sandbox)</a>',{html:true});}}).transform(response);
    return response;
  }
};
