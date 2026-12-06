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

test('explicitly enabled app issuers use their own configured provider and keep subjects isolated',async()=>{
 const calls=[];
 const env={SUPABASE_URL:'https://unit-test.supabase.co',SUPABASE_API_KEY:'legacy-fixture',
   CHIEF_SUPABASE_AUTH_ENABLED:'true',CHIEF_SUPABASE_URL:'https://chief-fixture.supabase.co',CHIEF_SUPABASE_API_KEY:'sb_publishable_chieffixture',
   THINK_TANK_SUPABASE_AUTH_ENABLED:'true',THINK_TANK_SUPABASE_URL:'https://thinktank-fixture.supabase.co',THINK_TANK_SUPABASE_API_KEY:'sb_publishable_thinkfixture',
   SUPABASE_FETCH:async(url,init)=>{
     calls.push([url,init.headers.apikey]);assert.equal(init.redirect,'error');
     return Response.json({id:sub,aud:'authenticated',is_anonymous:false,email_confirmed_at:'2025-01-01T00:00:00Z'});
   }};
 for(const [origin,key] of [['https://unit-test.supabase.co','legacy-fixture'],['https://chief-fixture.supabase.co','sb_publishable_chieffixture'],['https://thinktank-fixture.supabase.co','sb_publishable_thinkfixture']]){
   const issuer=origin+'/auth/v1';
   const r=await auth.fetch(req({...claim(),iss:issuer}),env);
   assert.equal(r.status,200);
   assert.equal((await r.json()).subject,issuer+'#'+sub);
   assert.deepEqual(calls.at(-1),[origin+'/auth/v1/user',key]);
 }
 assert.equal(calls.length,3);
});
test('disabled, unconfigured, duplicate and unapproved app issuers cannot forward a credential',async()=>{
 const base={SUPABASE_URL:'https://unit-test.supabase.co',SUPABASE_API_KEY:'legacy-fixture',
   CHIEF_SUPABASE_URL:'https://chief-fixture.supabase.co',CHIEF_SUPABASE_API_KEY:'sb_publishable_chieffixture'};
 for(const [settings,issuer,status] of [
   [{},'https://chief-fixture.supabase.co/auth/v1',401],
   [{CHIEF_SUPABASE_AUTH_ENABLED:'true',CHIEF_SUPABASE_API_KEY:''},'https://chief-fixture.supabase.co/auth/v1',503],
   [{CHIEF_SUPABASE_AUTH_ENABLED:'true',CHIEF_SUPABASE_URL:'https://untrusted.example'},'https://untrusted.example/auth/v1',503],
   [{CHIEF_SUPABASE_AUTH_ENABLED:'true',CHIEF_SUPABASE_URL:base.SUPABASE_URL},base.SUPABASE_URL+'/auth/v1',503],
   [{CHIEF_SUPABASE_AUTH_ENABLED:'true'},'https://unknown.supabase.co/auth/v1',401]
 ]){
   let calls=0;
   const r=await auth.fetch(req({...claim(),iss:issuer}),{...base,...settings,SUPABASE_FETCH:async()=>{calls++;throw Error('unexpected provider call');}});
   assert.equal(r.status,status);assert.equal(calls,0);
 }
});
