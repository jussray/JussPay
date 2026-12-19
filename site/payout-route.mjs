export const PAYOUT_HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'cache-control': 'no-store'
});

export async function servePayoutCheck(request, assets) {
  const path = new URL(request.url).pathname;
  if (path !== '/payout-check' && path !== '/payout-check.js') return null;
  const headers=new Headers({
    ...PAYOUT_HEADERS,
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
  const asset=await assets?.fetch(new Request(new URL(assetPath,request.url),{method:'GET'}));
  if(!asset?.ok)return new Response(null,{status:asset?.status===404?404:503,headers});
  headers.set('content-type',script?'text/javascript; charset=utf-8':'text/html; charset=utf-8');
  return new Response(request.method==='HEAD'?null:asset.body,{headers});
}
