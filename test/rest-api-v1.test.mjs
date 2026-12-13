import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
import {combinedEnv} from './harness.mjs';

const origin='https://billing.example';
const env={RELEASE_SHA:'0123456789abcdef0123456789abcdef01234567'};
const call=(path,method='GET',headers={},e=env)=>worker.fetch(new Request(origin+path,{method,headers}),e);
const parity=async(path,method='GET',headers={},e=env)=>{
  const legacy=await call(path,method,headers,e);
  const versioned=await call('/v1'+path,method,headers,e);
  assert.equal(versioned.status,legacy.status,path);
  assert.equal(versioned.headers.get('cache-control'),legacy.headers.get('cache-control'),path);
  assert.deepEqual(await versioned.json(),await legacy.json(),path);
};
test('v1 public reads preserve legacy output and exact release identity',async()=>{
  for(const path of ['/version','/health','/catalog'])await parity(path);
  assert.equal((await call('/v1/version')).status,200);
});
test('v1 checkout and order writes retain disabled-payment gates',async()=>{
  for(const path of ['/checkout','/subscriptions/orders','/subscriptions/checkout','/orders/checkout']){
    await parity(path,'POST');
    const response=await call('/v1'+path,'POST');
    assert.equal(response.status,503);
    assert.equal((await response.json()).error,'payments_disabled');
  }
});
test('v1 protected reads and portal retain the original failure behavior',async()=>{
  for(const [path,method] of [['/offer?product=promptos','GET'],['/entitlements','GET'],['/portal','POST'],['/subscriptions/status','GET'],['/subscriptions/entitlement','GET']])
    await parity(path,method,{'x-user-id':'forged'});
});
test('v1 enforces methods and rejects routes outside the explicit contract',async()=>{
  const wrong=await call('/v1/catalog','POST');
  assert.equal(wrong.status,405);
  assert.equal(wrong.headers.get('allow'),'GET');
  for(const path of ['/v1/webhook','/v1/jbh/checkout','/v1/site-sandbox/checkout','/v1/unknown','/v1/catalog/']){
    const response=await call(path,'POST');
    assert.equal(response.status,404,path);
    assert.equal((await response.json()).error,'not_found');
  }
});
test('versioned dispatch does not shadow the existing product-specific routes',async()=>{
  for(const path of ['/v1/promptos/membership','/v1/chief/offer']){
    const response=await call(path);
    assert.notEqual((await response.json()).error,'not_found');
  }
});

test('v1 billing dispatch uses the verified subject, not caller-provided identity', async()=>{
  const seen=[];
  const configured={
    ...env, STRIPE_LIVE:'false', STRIPE_SECRET_KEY:'sk_test_FAKE',
    STRIPE_WEBHOOK_SECRET:'whsec_fixture', STRIPE_API_VERSION:'fixture',
    TEST_STRIPE_CONFIG:JSON.stringify({approved:true,accountId:'acct_1U4xNyRs4gw4sfJH',verificationReceipt:'synthetic fixture',products:{}}),
    APP_ORIGIN:'https://app.example', PAYMENTS_ENABLED:'true',
    AUTH:{fetch:async request=>{
      const authorization=request.headers.get('authorization');
      assert.equal((await request.json()).audience,'jusspay');
      if(authorization!=='Bearer v1-fixture')return new Response(null,{status:401});
      return Response.json({subject:'fixture-customer',audience:'jusspay',expiresAt:Date.now()/1000+60});
    }},
    BILLING:{idFromName:key=>key,get:key=>({fetch:async request=>{
      seen.push([key,new URL(request.url).pathname,await request.json()]);
      return Response.json({ok:true});
    }})}
  };
  const denied=await call('/v1/entitlements','GET',{'x-user-id':'caller-id'},configured);
  assert.equal(denied.status,401);
  assert.deepEqual(seen,[]);
  const headers={authorization:'Bearer v1-fixture','x-user-id':'caller-id'};
  assert.equal((await call('/v1/subscriptions/status?purchase_id=purchase_fixture','GET',headers,configured)).status,200);
  const raw=JSON.stringify({plan:'fixture-plan',subject:'caller-id'});
  const request=new Request(origin+'/v1/subscriptions/orders',{method:'POST',headers,body:raw});
  assert.equal((await worker.fetch(request,configured)).status,200);
  assert.deepEqual(seen,[
    ['test:fixture-customer','/subscriptions/status',{query:{purchase_id:'purchase_fixture'},subject:'fixture-customer'}],
    ['test:fixture-customer','/subscriptions/orders',{raw,query:{},subject:'fixture-customer'}]
  ]);
});

test('v1 subscription order persists once using the server price and stays isolated', async()=>{
  const owner=combinedEnv({subject:'v1-owner'});
  const other=combinedEnv({subject:'v1-other'});
  const headers={authorization:'Bearer v1-fixture','content-type':'application/json'};
  const order=()=>new Request(origin+'/v1/subscriptions/orders',{
    method:'POST',headers,body:JSON.stringify({plan:'one',amount:1,customer_id:'caller-id'})
  });
  const first=await worker.fetch(order(),owner.env);
  assert.equal(first.status,201);
  const receipt=await first.json();
  assert.equal(receipt.amount_minor,499);
  assert.equal((await owner.getOrder(receipt.purchase_id)).customer_id,'v1-owner');
  const repeat=await worker.fetch(order(),owner.env);
  assert.equal((await repeat.json()).purchase_id,receipt.purchase_id);
  assert.equal((await owner.billing.orderStore().listOrders()).length,1);
  const status='/v1/subscriptions/status?purchase_id='+encodeURIComponent(receipt.purchase_id);
  assert.equal((await call(status,'GET',headers,owner.env)).status,200);
  assert.equal((await call(status,'GET',headers,other.env)).status,404);
});
