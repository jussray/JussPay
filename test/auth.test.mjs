import test from 'node:test';import assert from 'node:assert/strict';import auth from '../src/auth-supabase.mjs';
const sub='11111111-1111-4111-8111-111111111111';
const claim=()=>({sub,iss:'https://unit-test.supabase.co/auth/v1',aud:'authenticated',role:'authenticated',exp:Math.floor(Date.now()/1000)+60});
const token=c=>[Buffer.from('{"alg":"RS256"}').toString('base64url'),Buffer.from(JSON.stringify(c)).toString('base64url'),'unit-test-signature'].join('.');
const req=c=>new Request('https://auth.internal/verify',{method:'POST',headers:{authorization:`Bearer ${token(c)}`},body:'{"audience":"jusspay"}'});
test('auth adapter verifies token at fixed provider before returning issuer-qualified subject',async()=>{let calls=0;const env={SUPABASE_URL:'https://unit-test.supabase.co',SUPABASE_API_KEY:'unit-test-only',SUPABASE_FETCH:async(url,init)=>{calls++;assert.equal(url,'https://unit-test.supabase.co/auth/v1/user');assert.equal(init.redirect,'error');assert.equal(init.headers.apikey,'unit-test-only');return Response.json({id:sub,aud:'authenticated',is_anonymous:false,email_confirmed_at:'2025-01-01T00:00:00Z'});}};const r=await auth.fetch(req(claim()),env);assert.equal(r.status,200);assert.equal(calls,1);assert.equal((await r.json()).subject,`https://unit-test.supabase.co/auth/v1#${sub}`);assert.equal(r.headers.get('cache-control'),'no-store');});
test('expired, foreign issuer, wrong audience, malformed and anonymous tokens fail before provider calls',async()=>{for(const mutate of [c=>{c.exp=1;},c=>{c.iss='https://foreign.supabase.co/auth/v1';},c=>{c.aud='service_role';},c=>{c.is_anonymous=true;},c=>{c.sub='attacker';}]){const c=claim();mutate(c);const r=await auth.fetch(req(c),{SUPABASE_URL:'https://unit-test.supabase.co',SUPABASE_API_KEY:'unit-test-only',SUPABASE_FETCH:()=>{throw Error('must not call');}});assert.equal(r.status,401);}});
test('provider rejection and identity mismatch cannot authorize parsed JWT claims',async()=>{for(const response of [()=>new Response('',{status:401}),()=>Response.json({id:'22222222-2222-4222-8222-222222222222',aud:'authenticated'})]){const r=await auth.fetch(req(claim()),{SUPABASE_URL:'https://unit-test.supabase.co',SUPABASE_API_KEY:'unit-test-only',SUPABASE_FETCH:async()=>response()});assert.equal(r.status,401);}});
test('unconfigured or caller-controlled provider configuration never receives a token',async()=>{for(const url of [undefined,'http://unit-test.supabase.co','https://unit-test.supabase.co/path','https://user:pass@unit-test.supabase.co']){const r=await auth.fetch(req(claim()),{SUPABASE_URL:url,SUPABASE_API_KEY:'unit-test-only',SUPABASE_FETCH:()=>{throw Error('must not call');}});assert.equal(r.status,503);}});

test('Supabase provider must explicitly confirm email and non-anonymous identity',async()=>{
 const base={id:sub,aud:'authenticated',is_anonymous:false,email_confirmed_at:'2025-01-01T00:00:00Z'};
 for(const user of [{...base,email_confirmed_at:undefined},{...base,email_confirmed_at:null},{...base,email_confirmed_at:'invalid'},{...base,email_confirmed_at:'2999-01-01T00:00:00Z'},{...base,is_anonymous:true},{...base,is_anonymous:undefined}]){
  const r=await auth.fetch(req(claim()),{SUPABASE_URL:'https://unit-test.supabase.co',SUPABASE_API_KEY:'unit-test-only',SUPABASE_FETCH:async()=>Response.json(user)});
  assert.equal(r.status,401);
 }
});

test('MFA assurance is returned only after provider-confirmed token and identity',async()=>{
 const base={id:sub,aud:'authenticated',is_anonymous:false,email_confirmed_at:'2025-01-01T00:00:00Z'};
 const c={...claim(),aal:'aal2'};
 const env={SUPABASE_URL:'https://unit-test.supabase.co',SUPABASE_API_KEY:'unit-test-only',SUPABASE_FETCH:async()=>Response.json(base)};
 const accepted=await auth.fetch(req(c),env);
 assert.equal(accepted.status,200);
 assert.equal((await accepted.json()).assurance,'aal2');
 const ordinary=await auth.fetch(req({...c,aal:'aal1'}),env);
 assert.notEqual((await ordinary.json()).assurance,'aal2');
 const rejected=await auth.fetch(req(c),{...env,SUPABASE_FETCH:async()=>new Response('',{status:401})});
 assert.equal(rejected.status,401);
 assert.equal((await rejected.json()).assurance,undefined);
});
