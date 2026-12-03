// Scoped identity verifier; the separate read-only billing route evaluates existing entitlements.
const identityDeadlineMs=3000;
function untilAborted(start,signal){
  signal.throwIfAborted();
  let onAbort;
  const aborted=new Promise((_,reject)=>{
    onAbort=()=>reject(signal.reason);
    signal.addEventListener('abort',onAbort,{once:true});
  });
  return Promise.race([Promise.resolve().then(()=>{signal.throwIfAborted();return start();}),aborted])
    .finally(()=>signal.removeEventListener('abort',onAbort));
}
const endpoint='https://promptos-apple-auth.internal/verify';
const json=(body,status=200)=>Response.json(body,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
export async function verifyPromptosAppleIdentity(token,env,{product,operation,clock=()=>Math.floor(Date.now()/1000),deadline}={}){
  if(product!=='promptos'||operation!=='read_entitlements')return json({error:'identity_scope_denied'},403);
  if(env?.JUSSPAY_PROMPTOS_APPLE_IDENTITY_ENABLED!=='true'||typeof env?.PROMPTOS_APPLE_AUTH?.fetch!=='function')return json({error:'identity_unavailable'},503);
  if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))return json({error:'invalid_identity'},401);
  try{
    const budget=AbortSignal.timeout(identityDeadlineMs);
    const signal=deadline?AbortSignal.any([budget,deadline]):budget;
    const r=await untilAborted(()=>env.PROMPTOS_APPLE_AUTH.fetch(new Request(endpoint,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({audience:'jusspay',product:'promptos'}),redirect:'manual',signal})),signal);
    if(r.redirected||!r.ok)return json({error:[401,403].includes(r.status)?'invalid_identity':'identity_unavailable'},[401,403].includes(r.status)?401:503);
    if(!r.body)return json({error:'invalid_identity'},401);
    const reader=r.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let text='',size=0;
    try{while(true){const {done,value}=await untilAborted(()=>reader.read(),signal);if(done)break;size+=value.byteLength;if(size>1024){void reader.cancel().catch(()=>{});return json({error:'invalid_identity'},401);}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}finally{if(signal.aborted)void reader.cancel().catch(()=>{});reader.releaseLock();}
    let v;try{v=JSON.parse(text);}catch{return json({error:'invalid_identity'},401);}
    const now=clock();
    if(!v||Object.keys(v).length!==4||v.audience!=='jusspay'||v.product!=='promptos'||typeof v.subject!=='string'||v.subject.length>200||!/^https:\/\/appleid\.apple\.com#[A-Za-z0-9._-]+$/.test(v.subject)||!Number.isSafeInteger(now)||!Number.isSafeInteger(v.expiresAt)||v.expiresAt<=now||v.expiresAt>now+900)return json({error:'invalid_identity'},401);
    return json({subject:v.subject,audience:'jusspay',product:'promptos',expiresAt:v.expiresAt});
  }catch{return json({error:'identity_unavailable'},503);}
}
