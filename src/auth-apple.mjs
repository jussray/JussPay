// Apple callback identity verification only. The caller must obtain and consume
// expectedNonce from its own server-side, single-use authorization transaction.
// Do not expose this helper as a bearer-token billing or founder authority.
const ISSUER='https://appleid.apple.com';
const KEYS=ISSUER+'/auth/keys';
const deny=()=>({ok:false});
function decode(s){
 if(typeof s!=='string'||!s||! /^[A-Za-z0-9_-]+$/.test(s)||s.length%4===1)throw Error('invalid encoding');
 return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
}
function parse(s){
 const v=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decode(s)));
 if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid claims');
 return v;
}
export async function verifyAppleIdentity(token,expectedNonce,env={}){
 const audience=env.APPLE_SERVICES_ID;
 if(env.APPLE_SIGNIN_ENABLED!=='true'||typeof audience!=='string'||! /^[A-Za-z0-9.-]{1,255}$/.test(audience)||
    typeof expectedNonce!=='string'||expectedNonce.length<32||expectedNonce.length>256||
    typeof token!=='string'||token.length>8192)return deny();
 try{
  const p=token.split('.');if(p.length!==3)return deny();
  const h=parse(p[0]),c=parse(p[1]),now=Math.floor(Date.now()/1000);
  if(h.alg!=='RS256'||h.crit!==undefined||h.b64!==undefined||typeof h.kid!=='string'||! /^[A-Za-z0-9_-]{1,128}$/.test(h.kid)||
     c.iss!==ISSUER||c.aud!==audience||c.nonce!==expectedNonce||
     typeof c.sub!=='string'||! /^[A-Za-z0-9._-]{1,128}$/.test(c.sub)||
     !Number.isSafeInteger(c.iat)||c.iat>now+60||c.iat<now-600||
     !Number.isSafeInteger(c.exp)||c.exp<=now||c.exp<=c.iat||
     (c.nbf!==undefined&&(!Number.isSafeInteger(c.nbf)||c.nbf>now)))return deny();
  const r=await (env.APPLE_JWKS_FETCH||fetch)(KEYS,{method:'GET',redirect:'error',signal:AbortSignal.timeout(5000)});
  if(!r.ok)return deny();
  const data=await r.json();
  if(!Array.isArray(data.keys))return deny();
  const keys=data.keys.filter(k=>k&&k.kid===h.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig'));
  if(keys.length!==1)return deny();
  const key=await crypto.subtle.importKey('jwk',keys[0],{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  if(!Number.isSafeInteger(key.algorithm.modulusLength)||key.algorithm.modulusLength<2048)return deny();
  const valid=await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(p[2]),new TextEncoder().encode(p[0]+'.'+p[1]));
  if(!valid||c.exp<=Date.now()/1000)return deny();
  return {ok:true,subject:ISSUER+'#'+c.sub,expiresAt:c.exp};
 }catch{return deny();}
}
