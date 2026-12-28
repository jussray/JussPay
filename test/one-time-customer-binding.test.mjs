import test from 'node:test';
import assert from 'node:assert/strict';
import {checkoutOneTimeOrder,orderWebhook,validatePurchase} from '../src/subscriptions.mjs';

const subject='unit_subject',customer='cus_fixture',account='acct_fixture';
const initial={id:'purchase_fixture',product_id:'api',merchant_id:'juss',customer_id:subject,stripe_customer_id:null,amount_total:4900,currency:'usd',status:'pending',session_id:null};
const catalogue={api:{name:'Unit fixture',amount:4900,currency:'usd',merchant_id:'juss'}};
function fixture(opts={}){
  let order={...initial,...opts.order};
  const calls=[];
  const env={STRIPE_LIVE:'false',STRIPE_SECRET_KEY:'sk_test_fixture',APP_ORIGIN:'https://example.invalid',CATALOG:JSON.stringify(catalogue),...opts.env};
  const session={id:'cs_test_fixture',url:'https://checkout.stripe.com/c/pay/cs_test_fixture',mode:'payment',livemode:false,status:'open',payment_status:'unpaid',currency:'usd',amount_total:4900,client_reference_id:initial.id,customer,metadata:{purchase_id:initial.id,product_id:'api',merchant_id:'juss',jusspay_subject:subject},...opts.session};
  const fetchImpl=async(url,request={})=>{
    const path=new URL(url).pathname;
    calls.push({path,method:request.method||'GET',form:request.body});
    if(path==='/v1/account')return Response.json({id:account,charges_enabled:true,details_submitted:true,...opts.account});
    if(path==='/v1/customers/'+customer)return Response.json({id:customer,livemode:false,metadata:{jusspay_subject:subject},...opts.customerRecord});
    if(path==='/v1/checkout/sessions'&&request.method==='POST')return Response.json(session);
    if(path==='/v1/checkout/sessions/'+session.id)return Response.json(opts.readback||session);
    throw new Error('unexpected isolated fixture request');
  };
  const store={getOrder:async()=>order,putOrder:async updated=>{order=updated;}};
  const args=Object.assign({subject,customer,account},opts.args);
  return {calls,store,env,fetchImpl,session,get:()=>order,run:()=>checkoutOneTimeOrder(store,env,fetchImpl,{product_id:'api',purchase_id:initial.id},args.subject,args.customer,args.account)};
}
test('one-time checkout binds provider customer and server price before returning URL',async()=>{
  const f=fixture();
  assert.equal((await f.run()).status,200);
  const post=f.calls.find(x=>x.method==='POST');
  assert.equal(post.form.get('customer'),customer);
  assert.equal(post.form.get('metadata[jusspay_subject]'),subject);
  assert.equal(post.form.get('line_items[0][price_data][unit_amount]'),'4900');
  assert.equal(f.get().stripe_customer_id,customer);
  assert.equal(f.get().status,'pending');
});
for(const [name,opts,status,noCalls] of [
  ['no customer',{args:{customer:undefined}},503,true],
  ['wrong owner',{args:{subject:'other'}},403,true],
  ['mismatched stored customer',{order:{stripe_customer_id:'cus_other'}},503,true],
  ['live mode',{env:{STRIPE_LIVE:'true'}},503,true],
  ['wrong merchant provider account',{account:{id:'acct_other'}},503,false],
  ['wrong provider customer owner',{customerRecord:{metadata:{jusspay_subject:'other'}}},503,false],
  ['wrong checkout response customer',{session:{customer:'cus_other'}},502,false],
]){
  test('rejects '+name,async()=>{
    const f=fixture(opts),before=structuredClone(f.get());
    assert.equal((await f.run()).status,status);
    if(noCalls)assert.equal(f.calls.length,0);
    if(name==='wrong merchant provider account')assert.deepEqual(f.calls.map(x=>x.path),['/v1/account']);
    if(status!==502)assert.equal(f.calls.some(x=>x.method==='POST'),false);
    assert.deepEqual(f.get(),before);
  });
}
test('paid event and independent readback must match persisted binding',async()=>{
  const f=fixture();
  const order={...initial,session_id:f.session.id,stripe_customer_id:customer};
  const paid={...f.session,status:'complete',payment_status:'paid'};
  assert.equal(validatePurchase(paid,order),true);
  assert.equal(validatePurchase({...paid,customer:'cus_other'},order),false);
  assert.equal(validatePurchase({...paid,livemode:true},order),false);
  assert.equal(validatePurchase({...paid,metadata:{...paid.metadata,jusspay_subject:'other'}},order),false);
  const event={type:'checkout.session.completed',data:{object:paid}};
  for(const [readback,status] of [[{...paid,customer:'cus_other'},409],[paid,200]]){
    const x=fixture({order,readback});
    assert.equal((await orderWebhook(x.store,x.env,x.fetchImpl,event)).status,status);
    assert.equal(x.get().status,status===200?'paid':'pending');
  }
});
