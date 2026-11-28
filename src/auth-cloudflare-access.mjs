const json=(body,status=200)=>Response.json(body,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
const invalid=()=>json({error:'invalid_identity'},401);
const unavailable=()=>json({error:'auth_unavailable'},503);
const decoder=new TextDecoder('utf-8',{fatal:true});
function bytes(s){if(!/^[A-Za-z0-9_-]+$/.test(s)||s.length%4===1)throw Error('invalid encoding');return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));}
function object(s){const v=JSON.parse(decoder.decode(bytes(s)));if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid claims');return v;}
export default {async fetch(request,env){
  if(new URL(request.url).pathname!=='/verify'||request.method!=='POST')return json({error:'not_found'},404);
  let issuer;try{const u=new URL(env.ACCESS_ISSUER);if(u.protocol!=='https:'||u.origin!==env.ACCESS_ISSUER||! /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(u.hostname)||typeof env.ACCESS_AUDIENCE!=='string'||!env.ACCESS_AUDIENCE)throw Error();issuer=u.origin;}catch{return unavailable();}
  const authorization=request.headers.get('authorization');
  if(!authorization?.startsWith('Bearer ')||authorization.length>8192)return invalid();
  let head,claims,parts,signature;
  try{
    const text=await request.text();if(text.length>256||JSON.parse(text)?.audience!=='jusspay')return invalid();
    parts=authorization.slice(7).split('.');if(parts.length!==3)return invalid();
    head=object(parts[0]);claims=object(parts[1]);signature=bytes(parts[2]);
    const now=Math.floor(Date.now()/1000);
    if(head.alg!=='RS256'||typeof head.kid!=='string'||!head.kid||head.kid.length>200||
      claims.iss!==issuer||!Array.isArray(claims.aud)||!claims.aud.includes(env.ACCESS_AUDIENCE)||claims.type!=='app'||
      typeof claims.sub!=='string'||! /^[A-Za-z0-9_-]{1,100}$/.test(claims.sub)||typeof claims.email!=='string'||!claims.email||claims.common_name!==undefined||
      !Number.isSafeInteger(claims.iat)||claims.iat>now||!Number.isSafeInteger(claims.exp)||claims.exp<=now||claims.exp<=claims.iat||
      (claims.nbf!==undefined&&(!Number.isSafeInteger(claims.nbf)||claims.nbf>now)))return invalid();
  }catch{return invalid();}
  try{
    const r=await (env.ACCESS_FETCH||fetch)(issuer+'/cdn-cgi/access/certs',{redirect:'error',signal:AbortSignal.timeout(5000),headers:{accept:'application/json'}});
    if(!r.ok)return unavailable();const data=await r.json();if(!Array.isArray(data.keys))return unavailable();
    const keys=data.keys.filter(k=>k.kid===head.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig'));
    if(keys.length!==1)return invalid();
    const key=await crypto.subtle.importKey('jwk',keys[0],{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    const verified=await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,signature,new TextEncoder().encode(parts[0]+'.'+parts[1]));
    if(!verified||claims.exp<=Date.now()/1000)return invalid();
    return json({subject:issuer+'#'+claims.sub,audience:'jusspay',expiresAt:claims.exp});
  }catch{return unavailable();}
}};
