import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {verifyAppleIdentity} from '../src/auth-apple.mjs';
const nonce='fixture-server-generated-single-use-nonce';
const audience='company.example.fixture';
const b64=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
function fixture(bits,header={}){
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:bits});
 const jwk={...publicKey.export({format:'jwk'}),kid:'fixture',alg:'RS256',use:'sig'};
 const iat=Math.floor(Date.now()/1000)-1;
 const input=b64({alg:'RS256',kid:'fixture',...header})+'.'+b64({iss:'https://appleid.apple.com',aud:audience,sub:'fixture-user',iat,exp:iat+300,nonce});
 const token=input+'.'+sign('RSA-SHA256',Buffer.from(input),privateKey).toString('base64url');
 return {token,env:{APPLE_SIGNIN_ENABLED:'true',APPLE_SERVICES_ID:audience,APPLE_JWKS_FETCH:async()=>Response.json({keys:[jwk]})}};
}
test('rejects a valid signature from an undersized RSA key',async()=>{
 const {token,env}=fixture(1024);
 assert.deepEqual(await verifyAppleIdentity(token,nonce,env),{ok:false});
});
test('rejects JWT critical extensions that are not implemented',async()=>{
 const {token,env}=fixture(2048,{crit:['custom'],custom:true});
 assert.deepEqual(await verifyAppleIdentity(token,nonce,env),{ok:false});
});
test('accepts a normal 2048-bit signed identity without granting payment authority',async()=>{
 const {token,env}=fixture(2048);
 const result=await verifyAppleIdentity(token,nonce,env);
 assert.equal(result.ok,true);assert.equal(result.subject,'https://appleid.apple.com#fixture-user');
 assert.equal(result.role,undefined);assert.equal(result.assurance,undefined);
});
