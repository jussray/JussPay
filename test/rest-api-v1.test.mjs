import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';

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
