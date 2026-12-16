import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {verifyAppleIdentity} from '../src/auth-apple.mjs';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'apple-fixture',alg:'RS256',use:'sig'};
const clientId='company.jussco.jusspay.web.fixture';
const nonce='fixture-server-generated-single-use-nonce';
const now=()=>Math.floor(Date.now()/1000);
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function token(overrides={},header={}){
 const iat=now()-1;
 const data=b64({alg:'RS256',kid:jwk.kid,...header})+'.'+b64({iss:'https://appleid.apple.com',aud:clientId,sub:'fixture.apple.user',iat,exp:iat+300,nonce,...overrides});
 return data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url');
}
const env={APPLE_SIGNIN_ENABLED:'true',APPLE_SERVICES_ID:clientId,APPLE_JWKS_FETCH:async(url,opts)=>{
 assert.equal(url,'https://appleid.apple.com/auth/keys');assert.equal(opts.redirect,'error');
 return Response.json({keys:[jwk]});
}};
test('Apple signature, audience and server nonce establish a distinct subject, not billing authority',async()=>{
 const r=await verifyAppleIdentity(token({email:'relay@example.invalid',email_verified:true}),nonce,env);
 assert.equal(r.ok,true);assert.equal(r.subject,'https://appleid.apple.com#fixture.apple.user');
 assert.equal(r.assurance,undefined);assert.equal(r.role,undefined);assert.equal(r.audience,undefined);
});
test('Apple identity fails closed for absent registration or missing trusted nonce',async()=>{
 assert.equal((await verifyAppleIdentity(token(),nonce,{})).ok,false);
 assert.equal((await verifyAppleIdentity(token(),undefined,env)).ok,false);
 assert.equal((await verifyAppleIdentity(token(),nonce,{...env,APPLE_SIGNIN_ENABLED:'false'})).ok,false);
});
test('wrong nonce, issuer, audience, expiry, algorithm and forged signature are denied',async()=>{
 for(const c of [{nonce:'wrong'},{nonce:undefined},{iss:'https://other.invalid'},{aud:'other'},{exp:now()-10},{iat:now()+200},{sub:''}])assert.equal((await verifyAppleIdentity(token(c),nonce,env)).ok,false);
 assert.equal((await verifyAppleIdentity(token({},{alg:'none'}),nonce,env)).ok,false);
 const p=token().split('.');p[1]=b64({iss:'https://appleid.apple.com',aud:clientId,sub:'victim',iat:now()-1,exp:now()+300,nonce});
 assert.equal((await verifyAppleIdentity(p.join('.'),nonce,env)).ok,false);
});
test('missing, duplicate and unavailable provider keys fail closed',async()=>{
 for(const response of [Response.json({keys:[]}),Response.json({keys:[jwk,jwk]}),new Response('',{status:503})])assert.equal((await verifyAppleIdentity(token(),nonce,{...env,APPLE_JWKS_FETCH:async()=>response})).ok,false);
});
