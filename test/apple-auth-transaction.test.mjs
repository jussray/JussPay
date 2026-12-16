import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync,sign} from 'node:crypto';
import {beginAppleAuthorization,completeAppleAuthorization} from '../src/apple-auth-transaction.mjs';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'fixture',alg:'RS256',use:'sig'};
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const id='company.example.jusspay.fixture',redirect='https://jusspay.jussco.company/account/apple/callback';
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../auth/migrations/0001_apple_transactions.sql',import.meta.url),'utf8'));
 const d1={prepare:sql=>({bind:(...args)=>({run:async()=>db.prepare(sql).run(...args),first:async()=>db.prepare(sql).get(...args)||null})})};
 let nonce='',exchanges=0;
 const env={APPLE_AUTH_DB:d1,APPLE_SIGNIN_ENABLED:'true',APPLE_SERVICES_ID:id,APPLE_CLIENT_SECRET:'synthetic-test-secret',APPLE_REDIRECT_URI:redirect,
  APPLE_JWKS_FETCH:async()=>Response.json({keys:[jwk]}),
  APPLE_TOKEN_FETCH:async(url,opts)=>{
   assert.equal(url,'https://appleid.apple.com/auth/token');assert.equal(opts.redirect,'error');
   const body=new URLSearchParams(opts.body);assert.equal(body.get('client_id'),id);assert.equal(body.get('redirect_uri'),redirect);assert.equal(body.get('grant_type'),'authorization_code');exchanges++;
   const iat=Math.floor(Date.now()/1000)-1;
   const data=b64({alg:'RS256',kid:jwk.kid})+'.'+b64({iss:'https://appleid.apple.com',aud:id,sub:'fixture-user',iat,exp:iat+300,nonce});
   return Response.json({id_token:data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url')});
  }};
 return {db,env,exchanges:()=>exchanges,setNonce:v=>nonce=v};
}
test('callback consumes a browser-bound authorization exactly once even with concurrent requests',async()=>{
 const f=fixture();const start=await beginAppleAuthorization(f.env);assert.equal(start.ok,true);
 const u=new URL(start.authorizationUrl);assert.equal(u.origin,'https://appleid.apple.com');assert.equal(u.searchParams.get('response_type'),'code');assert.equal(u.searchParams.get('redirect_uri'),redirect);
 f.setNonce(u.searchParams.get('nonce'));
 const input={state:u.searchParams.get('state'),browserBinding:start.browserBinding,code:'fixture-code'};
 const results=await Promise.all([completeAppleAuthorization(input,f.env),completeAppleAuthorization(input,f.env)]);
 assert.equal(results.filter(r=>r.ok).length,1);assert.equal(f.exchanges(),1);
 const identity=results.find(r=>r.ok);assert.equal(identity.subject,'https://appleid.apple.com#fixture-user');assert.equal(identity.role,undefined);assert.equal(identity.access_token,undefined);
});
test('wrong browser binding cannot consume a valid pending authorization',async()=>{
 const f=fixture();const start=await beginAppleAuthorization(f.env);const u=new URL(start.authorizationUrl);f.setNonce(u.searchParams.get('nonce'));
 const input={state:u.searchParams.get('state'),browserBinding:start.browserBinding,code:'fixture'};
 assert.equal((await completeAppleAuthorization({...input,browserBinding:'x'.repeat(43)},f.env)).ok,false);assert.equal(f.exchanges(),0);
 assert.equal((await completeAppleAuthorization(input,f.env)).ok,true);
});
test('expired state and missing credentials fail closed',async()=>{
 const f=fixture();assert.equal((await beginAppleAuthorization({...f.env,APPLE_CLIENT_SECRET:''})).ok,false);
 const start=await beginAppleAuthorization(f.env);const u=new URL(start.authorizationUrl);
 f.db.exec('UPDATE apple_auth_transactions SET expires_at=0');
 assert.equal((await completeAppleAuthorization({state:u.searchParams.get('state'),browserBinding:start.browserBinding,code:'fixture'},f.env)).ok,false);assert.equal(f.exchanges(),0);
});
test('failed token exchange cannot be replayed and does not expose provider response',async()=>{
 const f=fixture();const start=await beginAppleAuthorization(f.env);const u=new URL(start.authorizationUrl);
 const input={state:u.searchParams.get('state'),browserBinding:start.browserBinding,code:'fixture'};
 const fail={...f.env,APPLE_TOKEN_FETCH:async()=>new Response('synthetic-private-provider-error',{status:400})};
 assert.deepEqual(await completeAppleAuthorization(input,fail),{ok:false});
 assert.deepEqual(await completeAppleAuthorization(input,f.env),{ok:false});assert.equal(f.exchanges(),0);
});
