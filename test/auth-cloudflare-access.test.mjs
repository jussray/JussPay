import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import auth from '../src/auth-cloudflare-access.mjs';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'fixture-key',alg:'RS256'};
const issuer='https://fixture.cloudflareaccess.com',aud='sandbox-audience';
const now=Math.floor(Date.now()/1000);
const base={iss:issuer,aud:[aud],sub:'fixture-user',email:'user@example.com',type:'app',iat:now-1,nbf:now-1,exp:now+300};
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function jwt(claims=base,head={alg:'RS256',kid:jwk.kid}){const data=b64(head)+'.'+b64(claims);return data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url');}
const env={ACCESS_ISSUER:issuer,ACCESS_AUDIENCE:aud,ACCESS_FETCH:async url=>{assert.equal(url,issuer+'/cdn-cgi/access/certs');return Response.json({keys:[jwk]});}};
const verify=(token,e=env)=>auth.fetch(new Request('https://auth.internal/verify',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:'{"audience":"jusspay"}'}),e);
test('signed human identity produces issuer scoped subject, not founder role',async()=>{const r=await verify(jwt());assert.equal(r.status,200);assert.deepEqual(await r.json(),{subject:issuer+'#fixture-user',audience:'jusspay',expiresAt:base.exp});});
for(const [name,changes] of [['wrong audience',{aud:['other']}],['wrong issuer',{iss:'https://other.cloudflareaccess.com'}],['expired',{exp:now-1}],['future token',{nbf:now+100}],['service token',{sub:'',email:undefined,common_name:'service'}],['org token',{type:'org'}]])test(name,async()=>assert.equal((await verify(jwt({...base,...changes}))).status,401));
test('tampered payload rejected',async()=>{const t=jwt().split('.');t[1]=b64({...base,sub:'other-user'});assert.equal((await verify(t.join('.'))).status,401);});
test('unsigned algorithm rejected',async()=>assert.equal((await verify(jwt(base,{alg:'none',kid:jwk.kid}))).status,401));
test('missing configuration fails closed',async()=>assert.equal((await verify(jwt(),{})).status,503));
test('key endpoint failure fails closed',async()=>assert.equal((await verify(jwt(),{...env,ACCESS_FETCH:async()=>new Response('',{status:503})})).status,503));

test('production billing verifier accepts explicitly enabled Access identity without Supabase and isolates users',async()=>{
 const production=(await import('../src/auth-supabase.mjs')).default;
 const verifyProduction=(token,settings)=>production.fetch(new Request('https://auth.internal/verify',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:'{"audience":"jusspay"}'}),settings);
 const settings={...env,CLOUDFLARE_ACCESS_AUTH_ENABLED:'true'};
 for(const sub of ['customer-one','customer-two']){
  const r=await verifyProduction(jwt({...base,sub}),settings);
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{subject:issuer+'#'+sub,audience:'jusspay',expiresAt:base.exp});
 }
 assert.equal((await verifyProduction(jwt({...base,aud:['wrong']}),settings)).status,401);
 assert.equal((await verifyProduction(jwt(),env)).status,503);
 const unavailable=await verifyProduction(jwt(),{...settings,ACCESS_FETCH:async()=>new Response('',{status:503})});
 assert.equal(unavailable.status,503);
});
