const routes=Object.freeze({catalog:'GET',entitlements:'GET',checkout:'POST',portal:'POST',config:'GET'});
const reply=(body,status=200)=>Response.json(body,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff','x-robots-tag':'noindex'}});
const err=(error,status)=>reply({error},status);
export const accessMode=env=>env.SITE_BILLING_MODE==='sandbox'&&env.SITE_AUTH_MODE==='cloudflare-access';
export function accessAuthorization(request){const token=request.headers.get('cf-access-jwt-assertion');return token&&token.length<=8185&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)?'Bearer '+token:null;}
export function publicAuthConfig(env){
  if(accessMode(env))return null;
  try{const u=new URL(env.SUPABASE_URL),key=env.SUPABASE_PUBLISHABLE_KEY;if(u.protocol!=='https:'||u.origin!==env.SUPABASE_URL||typeof key!=='string'||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))return null;return {url:u.origin,key,...(env.SITE_BILLING_MODE==='sandbox'&&env.SITE_REGISTRATION_ENABLED==='true'?{registrationEnabled:true}:{})};}catch{return null;}
}
async function readBody(r){
  if(!/^application\/json(?:\s*;|$)/i.test(r.headers.get('content-type')||''))throw Error('invalid_body');
  const reader=r.body?.getReader();if(!reader)throw Error('invalid_body');let n=0;const chunks=[];
  try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>4096){await reader.cancel();throw Error('invalid_body');}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(n);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));if(!body||typeof body!=='object'||Array.isArray(body))throw Error('invalid_body');return body;
}
export async function handleBilling(request,env){
  const u=new URL(request.url),name=u.pathname.slice('/api/account/'.length);
  if(!u.pathname.startsWith('/api/account/')||!Object.hasOwn(routes,name)||u.search)return err('not_found',404);
  if(request.method!==routes[name])return err('method_not_allowed',405);
  if(env.SITE_BILLING_MODE!=='sandbox'||!env.BILLING_API)return err('sandbox_unavailable',503);
  if(env.SITE_AUTH_MODE!==undefined&&!['supabase','cloudflare-access'].includes(env.SITE_AUTH_MODE))return err('auth_unconfigured',503);
  const access=accessMode(env);
  if(!access&&name==='config'){const c=publicAuthConfig(env);return c?reply(c):err('auth_unconfigured',503);}
  const auth=access?accessAuthorization(request):request.headers.get('authorization');
  if((access||name!=='catalog')&&(!auth||auth.length>8192||!/^Bearer [A-Za-z0-9._~-]+$/.test(auth)))return err('authentication_required',401);
  if(access){
    if(!env.AUTH)return err('auth_unconfigured',503);
    try{
      const verified=await env.AUTH.fetch(new Request('https://auth.internal/verify',{method:'POST',headers:{authorization:auth,'content-type':'application/json'},body:JSON.stringify({audience:'jusspay'})}));
      if(!verified.ok)return err(verified.status>=500?'auth_unconfigured':'authentication_required',verified.status>=500?503:401);
      const identity=await verified.json();
      if(typeof identity?.subject!=='string'||!identity.subject||identity.subject.length>200||identity.audience!=='jusspay'||!Number.isFinite(identity.expiresAt)||identity.expiresAt<=Date.now()/1000)return err('authentication_required',401);
    }catch{return err('auth_unconfigured',503);}
    if(name==='config')return reply({provider:'cloudflare-access'});
  }
  const headers=new Headers({accept:'application/json'});if(access||name!=='catalog')headers.set('authorization',auth);
  let body;
  if(request.method==='POST'){
    if(request.headers.get('origin')!==u.origin)return err('origin_denied',403);
    try{const input=await readBody(request);if(name==='portal'){if(Object.keys(input).length)throw Error();body={};}else{if(Object.keys(input).some(k=>!['product','introConsent'].includes(k))||typeof input.product!=='string'||! /^[a-z0-9_]{1,80}$/.test(input.product))throw Error();body={product:input.product};if(Object.hasOwn(input,'introConsent'))body.introConsent=input.introConsent;}}catch{return err('invalid_request',400);}
    headers.set('content-type','application/json');
  }
  try{const upstream=await env.BILLING_API.fetch(new Request('https://billing.internal/site-sandbox/'+name,{method:request.method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error'}));
    if(!upstream.ok)return err('billing_request_failed',upstream.status>=400&&upstream.status<=599?upstream.status:502);
    const data=await upstream.json();
    if(name==='checkout'||name==='portal'){const url=new URL(data.url);const host=name==='checkout'?'checkout.stripe.com':'billing.stripe.com';if(url.protocol!=='https:'||url.hostname!==host||url.port||url.username||url.password)return err('invalid_provider_url',502);return reply({url:url.href});}
    return reply(data);
  }catch{return err('billing_unavailable',502);}
}
