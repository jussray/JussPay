import test from 'node:test';
import assert from 'node:assert/strict';
import {checkoutOneTimeOrder,checkoutTestSubscription,TEST_PLANS} from '../src/subscriptions.mjs';

const plan=TEST_PLANS.one;
const subject='customer_fixture',customer='cus_fixture';
const oneTime={id:'purchase_fixture',product_id:'api',merchant_id:'jussco',amount_total:1000,currency:'usd',status:'pending',session_id:null,customer_id:subject,stripe_customer_id:null};
const recurring={...oneTime,product_id:plan.product_id,merchant_id:plan.merchant_id,amount_total:plan.amount,currency:plan.currency,plan:plan.id};
const env={STRIPE_LIVE:'false',STRIPE_SECRET_KEY:'sk_test_fixture',APP_ORIGIN:'https://example.invalid',CATALOG:JSON.stringify({api:{name:'API',amount:1000,currency:'usd',merchant_id:'jussco'}})};
const price={id:plan.price_id,product:plan.stripe_product_id,active:true,livemode:false,type:'recurring',currency:plan.currency,unit_amount:plan.amount,recurring:{interval:'month',interval_count:1,usage_type:'licensed'}};
function setup(order,mode,patch={}){
  const initial=structuredClone(order);
  let current=structuredClone(order),writes=0;
  const calls=[];
  const session={id:'cs_test_fixture',url:'https://checkout.stripe.com/c/pay/cs_test_fixture#fidfixture%2Fencoded',mode,livemode:false,status:'open',payment_status:'unpaid',currency:order.currency,amount_total:order.amount_total,
    client_reference_id:order.id,metadata:{purchase_id:order.id,product_id:order.product_id,merchant_id:order.merchant_id,jusspay_subject:subject},
    customer};
  const fetchImpl=async(url,opts={})=>{
    const path=new URL(url).pathname;
    calls.push({path,method:opts.method||'GET',form:opts.body});
    if(path==='/v1/account')return Response.json({id:'acct_fixture',charges_enabled:true,details_submitted:true});
    if(path==='/v1/customers/'+customer)return Response.json({id:customer,livemode:false,metadata:{jusspay_subject:subject}});
    if(path.startsWith('/v1/prices/'))return Response.json(price);
    assert.equal(path,'/v1/checkout/sessions');
    assert.equal(opts.method,'POST');
    return Response.json({...session,...patch});
  };
  const store={getOrder:async id=>id===current.id?current:null,putOrder:async next=>{writes++;current=next;}};
  const run=()=>mode==='payment'?checkoutOneTimeOrder(store,env,fetchImpl,{product_id:order.product_id,purchase_id:order.id},subject,customer,'acct_fixture'):
    checkoutTestSubscription(store,env,fetchImpl,subject,{plan:plan.id,purchase_id:order.id},customer);
  return {run,calls,session,initial,read:()=>({current,writes})};
}
for(const [mode,order] of [['payment',oneTime],['subscription',recurring]]){
  test(`legacy ${mode}: eligible wallet routing is provider-selected while order remains pending`,async()=>{
    const f=setup(order,mode);
    const result=await f.run();
    assert.equal(result.status,200); assert.equal(result.body.checkout_url,f.session.url);
    const create=f.calls.find(c=>c.method==='POST');
    assert.equal(create.form.get('payment_method_types[0]'),null);
    assert.equal(create.form.get('automatic_payment_methods[enabled]'),null);
    assert.equal(f.read().current.session_id,f.session.id);
    assert.equal(f.read().current.status,'pending');
    assert.equal(f.read().writes,1);
  });
  test(`legacy ${mode}: actual Stripe /g/pay/ session path remains supported, fragment unchanged`,async()=>{
    const url='https://checkout.stripe.com/g/pay/cs_test_fixture#fidfixture%2Fencoded';
    const f=setup(order,mode,{url});
    const result=await f.run();
    assert.equal(result.status,200);
    assert.equal(result.body.checkout_url,url);
    assert.equal(f.read().current.session_id,f.session.id);
    assert.equal(f.read().writes,1);
  });
  test(`legacy ${mode}: reject corrupt or unrelated provider sessions before recording or returning URL`,async()=>{
    const expected=setup(order,mode).session;
    const variations={
      foreign_url:{url:'https://wallet-redirect.example/checkout'},
      userinfo_url:{url:'https://checkout.stripe.com@wallet-redirect.example/checkout'},
      root_url:{url:'https://checkout.stripe.com/'},
      malformed_url:{url:'https://checkout.stripe.com/c/pay/cs_test_fixture#fidfixture%2Fencoded\n'},
      other_session:{url:'https://checkout.stripe.com/c/pay/cs_test_other_fixture#fidfixture%2Fencoded'},
      other_g_session:{url:'https://checkout.stripe.com/g/pay/cs_test_other_fixture#fidfixture%2Fencoded'},
      normalized_g_path:{url:'https://checkout.stripe.com/g/pay/other/../cs_test_fixture'},
      unapproved_group:{url:'https://checkout.stripe.com/x/pay/cs_test_fixture'},
      prefix_collision:{url:'https://checkout.stripe.com/c/pay/cs_test_fixture_other'},
      unrelated_path:{url:'https://checkout.stripe.com/c/pay/cs_test_fixture/suffix'},
      unapproved_path:{url:'https://checkout.stripe.com/pay/cs_test_fixture'},
      normalized_path:{url:'https://checkout.stripe.com/c/pay/other/../cs_test_fixture'},
      escaped_path:{url:'https://checkout.stripe.com/c/pay/cs_test_%66ixture'},
      wrong_id:{id:'cs_live_fixture'},
      malformed_id:{id:'non_session'},
      live_mode:{livemode:true},
      unknown_mode:{livemode:undefined},
      wrong_checkout_mode:{mode:'setup'},
      already_complete:{status:'complete',payment_status:'paid'},
      wrong_amount:{amount_total:order.amount_total+1},
      wrong_currency:{currency:'eur'},
      wrong_ref:{client_reference_id:'wrong_order'},
      wrong_merchant:{metadata:{...expected.metadata,merchant_id:'other'}},
      wrong_order:{metadata:{...expected.metadata,purchase_id:'other'}},
      wrong_product:{metadata:{...expected.metadata,product_id:'other'}},
      wrong_subject:{metadata:{...expected.metadata,jusspay_subject:'another'}},
        wrong_customer:{customer:'cus_other'},
    };
    for(const [name,patch] of Object.entries(variations)){
      const f=setup(order,mode,patch);
      const result=await f.run();
      assert.equal(result.status,502,name);
      assert.equal(result.body.checkout_url,undefined,name);
      assert.deepEqual(f.read(),{current:f.initial,writes:0},name);
    }
  });
}
