// JBH hair-order lane (src/jbh-orders.mjs): gate, pricing authority, provider
// reconciliation, idempotency, refund hold and PII boundaries. Fake provider fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
import {JbhOrderBook,priceOrder,reconcileSession,JBH_LIVE_ACCOUNT} from '../src/jbh-orders.mjs';
import {jbhVendorAdapters,liveVendorAuthority,vendorOwnerPlan} from '../src/jbh-vendor-adapters.mjs';
import {memoryStorage} from './harness.mjs';

const STOREFRONT_KEY='sf_'+'a'.repeat(40);
const OWNER_KEY='ow_'+'b'.repeat(40);
const WEBHOOK_SECRET='whsec_jbh_local';
const CATALOG={
  'BRAZ-SEW-BW-10-12-14':{approved:true,name:'Body Wave Human Hair Bundle Deal 10/12/14',unitAmount:18900,currency:'usd',vendor:'dropship-beauty'},
  'BRAZ-TRANS-CLO-DW-12':{approved:true,name:'Deep Wave 4x4 Transparent Lace Closure 12',unitAmount:6900,currency:'usd',vendor:'dropship-beauty'},
  'JBH-BS-14':{approved:true,name:'Lawless Bone Straight Bundle 14',unitAmount:7500,currency:'usd',vendor:'manual-procurement'}
};

function jbhEnv(overrides={}){
  const calls=[];
  const sessions=new Map(),byKey=new Map(),intents=new Map();
  const charge={id:'ch_1',payment_intent:'pi_test_1',refunded:true};
  const env={
    JBH_ORDERS_ENABLED:'true',JBH_STRIPE_LIVE:'false',JBH_STRIPE_SECRET_KEY:'sk_test_FAKE',JBH_STRIPE_WEBHOOK_SECRET:WEBHOOK_SECRET,
    JBH_STRIPE_API_VERSION:'test-only',JBH_TEST_ACCOUNT_ID:'acct_1TestJbhSandbox',JBH_STOREFRONT_KEY:STOREFRONT_KEY,JBH_OWNER_KEY:OWNER_KEY,
    JBH_STOREFRONT_ORIGIN:'https://jussbeautifulhair.com',JBH_CATALOG:JSON.stringify(CATALOG),
    JBH_SHIPPING:JSON.stringify({standard:800,express:1500,freeStandardOver:7000}),
    JBH_JUSSPAY_RECEIPTS_ENABLED:'true',JBH_JUSSPAY_RECEIPT_SECRET:'r'.repeat(40),
    JBH_PRIVATE_WORKER:{fetch:async request=>Response.json(sandboxReceiptAck(await request.json()))},
    STRIPE_FETCH:async(url,init={})=>{
      const u=String(url).replace('https://api.stripe.com/v1/','');calls.push({path:u,method:init.method||'GET',headers:init.headers,body:init.body?Object.fromEntries(init.body):null});
      if(u==='account')return Response.json({id:env.__accountId||(env.JBH_STRIPE_LIVE==='true'?JBH_LIVE_ACCOUNT:'acct_1TestJbhSandbox'),charges_enabled:true,details_submitted:true});
      if(u==='checkout/sessions'&&init.method==='POST'){
        const k=init.headers['Idempotency-Key'];if(byKey.has(k))return Response.json(sessions.get(byKey.get(k)));
        const b=Object.fromEntries(init.body);const live=env.JBH_STRIPE_LIVE==='true';const id=`cs_${live?'live':'test'}_${sessions.size+1}`;byKey.set(k,id);
        intents.set(`pi_${live?'live':'test'}_${sessions.size+1}`,{id:`pi_${live?'live':'test'}_${sessions.size+1}`,livemode:live,metadata:{jbh_order_id:b['payment_intent_data[metadata][jbh_order_id]']}});
        let subtotal=0;for(let i=0;b[`line_items[${i}][quantity]`];i++){
          const priceId=b[`line_items[${i}][price]`];
          const amount=priceId?env.__priceFixtures?.[priceId]?.unit_amount:b[`line_items[${i}][price_data][unit_amount]`];
          if(!Number.isSafeInteger(Number(amount)))return new Response('{}',{status:400});
          subtotal+=Number(b[`line_items[${i}][quantity]`])*Number(amount);
        }
        const shipping=Number(b['shipping_options[0][shipping_rate_data][fixed_amount][amount]']);
        sessions.set(id,{id,object:'checkout.session',mode:'payment',livemode:live,currency:'usd',client_reference_id:b.client_reference_id,metadata:{jbh_order_id:b['metadata[jbh_order_id]']},amount_subtotal:subtotal,amount_total:subtotal+shipping,total_details:{amount_shipping:shipping},payment_status:'unpaid',status:'open',url:`https://checkout.stripe.com/c/pay/${id}`});
        return Response.json(sessions.get(id));
      }
      if(u.endsWith('/expire')&&u.startsWith('checkout/sessions/')&&init.method==='POST'){
        const s=sessions.get(decodeURIComponent(u.split('/')[2]));
        if(!s||s.status!=='open'||s.payment_status!=='unpaid')return new Response('{}',{status:400});
        s.status='expired';s.url=null;return Response.json(s);
      }
      if(u.startsWith('checkout/sessions/'))return Response.json(sessions.get(decodeURIComponent(u.split('/')[2])));
      if(u.startsWith('charges/'))return Response.json({...charge,payment_intent:env.JBH_STRIPE_LIVE==='true'?'pi_live_1':'pi_test_1',livemode:env.JBH_STRIPE_LIVE==='true'});
      if(u.startsWith('payment_intents/'))return intents.has(u.split('/')[1])?Response.json(intents.get(u.split('/')[1])):new Response('{}',{status:404});
      return new Response('{}',{status:404});
    },
    ...overrides
  };
  const book=new JbhOrderBook({storage:memoryStorage()},env);
  env.JBH_ORDERS={idFromName:n=>n,get:()=>book};
  return {env,calls,sessions,book,charge};
}

const post=(path,body,headers={})=>new Request('https://pay.example'+path,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(path==='/jbh/checkout'&&body&&!('requestId' in body)?{...body,requestId:crypto.randomUUID()}:body)});
const get=(path,headers={})=>new Request('https://pay.example'+path,{headers});
const sf={'x-jbh-storefront-key':STOREFRONT_KEY};

async function signed(event,secret=WEBHOOK_SECRET){
  const raw=JSON.stringify(event),t=Math.floor(Date.now()/1000);
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sig=[...new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(`${t}.${raw}`)))].map(x=>x.toString(16).padStart(2,'0')).join('');
  return new Request('https://pay.example/jbh/webhook',{method:'POST',headers:{'stripe-signature':`t=${t},v1=${sig}`},body:raw});
}
const completed=(id,sessionId,extra={})=>({id,livemode:false,type:'checkout.session.completed',data:{object:{id:sessionId,...extra}}});
const sandboxReceiptAck=(payload,patch={})=>({
  schema:'jbh-private/jusspay-sandbox-receipt@v1',received:true,livemode:false,
  orderId:payload.orderId,eventId:payload.eventId,paymentIntentId:payload.paymentIntentId,
  state:payload.state==='awaiting_owner_dispatch'?'awaiting_owner_review':'hold',duplicate:false,...patch
});


async function paidOrder(h,items){
  const selected=items || (h.env.JBH_STRIPE_LIVE==='true'?[{sku:'BRAZ-SEW-BW-10-12-14',quantity:1}]:[{sku:'BRAZ-SEW-BW-10-12-14',quantity:1},{sku:'JBH-BS-14',quantity:2}]);
  const r=await worker.fetch(post('/jbh/checkout',{items:selected},{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
  assert.equal(r.status,200);
  const {orderId}=await r.json();
  const sessionId=[...h.sessions.keys()].at(-1);
  Object.assign(h.sessions.get(sessionId),{payment_status:'paid',status:'complete',payment_intent:`pi_${h.env.JBH_STRIPE_LIVE==='true'?'live':'test'}_${sessionId.split('_').pop()}`,
    collected_information:{shipping_details:{name:'Test Buyer',address:{line1:'1 Test St',city:'Testville',state:'MD',postal_code:'21201',country:'US'}}},
    customer_details:{email:'buyer@example.test',phone:'+15555550100'}});
  return {orderId,sessionId};
}

test('health requires a matching storefront secret and never opens a payment session',async()=>{
  const h=jbhEnv();
  const unauthorized=await worker.fetch(get('/jbh/health'),h.env);
  assert.equal(unauthorized.status,401);
  assert.equal((await unauthorized.json()).error,'storefront_key_required');
  assert.equal(h.calls.length,0);
  const ready=await worker.fetch(get('/jbh/health',sf),h.env);
  assert.equal(ready.status,200);
  assert.deepEqual(await ready.json(),{ready:true,mode:'sandbox',chargesEnabled:true,unitAmounts:Object.fromEntries(Object.entries(CATALOG).map(([sku,p])=>[sku,p.unitAmount]))});
  assert.equal(h.calls.some(c=>c.path==='checkout/sessions'),false);
  const invalidMethod=await worker.fetch(post('/jbh/health',{},sf),h.env);
  assert.equal(invalidMethod.status,405);
  h.env.JBH_ORDERS_ENABLED='false';
  const disabled=await worker.fetch(get('/jbh/health',sf),h.env);
  assert.equal(disabled.status,503);
  assert.equal((await disabled.json()).error,'jbh_orders_disabled');
});

test('health refuses live checkout without approval and the exact Beauty Co account',async()=>{
  const h=liveEnv({JBH_FOUNDER_LIVE_APPROVAL:undefined,
    JBH_CATALOG:JSON.stringify({'BRAZ-SEW-BW-10-12-14':CATALOG['BRAZ-SEW-BW-10-12-14']})});
  const held=await worker.fetch(get('/jbh/health',sf),h.env);
  assert.equal(held.status,503);
  assert.equal((await held.json()).error,'jbh_live_not_approved');
  assert.equal(h.calls.length,0);
  h.env.JBH_FOUNDER_LIVE_APPROVAL='approved-v1';
  const ready=await worker.fetch(get('/jbh/health',sf),h.env);
  assert.equal(ready.status,200);
  assert.deepEqual(await ready.json(),{ready:true,mode:'live',chargesEnabled:true,unitAmounts:{'BRAZ-SEW-BW-10-12-14':18900}});
  h.env.__accountId='acct_wrong';
  const wrong=await worker.fetch(get('/jbh/health',sf),h.env);
  assert.equal(wrong.status,503);
  assert.equal((await wrong.json()).error,'jbh_stripe_account_mismatch');
  assert.equal(h.calls.some(c=>c.path==='checkout/sessions'),false);
});

test('health fails closed on missing approved catalog and shipping contract',async()=>{
  const h=jbhEnv({JBH_CATALOG:'{}'});
  const empty=await worker.fetch(get('/jbh/health',sf),h.env);
  assert.equal(empty.status,503);
  assert.equal((await empty.json()).error,'jbh_catalog_unavailable');
  h.env.JBH_CATALOG=JSON.stringify(CATALOG);
  h.env.JBH_SHIPPING='{}';
  const shipping=await worker.fetch(get('/jbh/health',sf),h.env);
  assert.equal(shipping.status,503);
  assert.equal((await shipping.json()).error,'jbh_shipping_invalid');
  assert.equal(h.calls.length,0);
});

test('the hair lane is off unless JBH_ORDERS_ENABLED is true',async()=>{
  const h=jbhEnv({JBH_ORDERS_ENABLED:'false'});
  const r=await worker.fetch(post('/jbh/checkout',{items:[{sku:'JBH-BS-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
  assert.equal(r.status,503);assert.equal((await r.json()).error,'jbh_orders_disabled');assert.equal(h.calls.length,0);
});

test('sandbox mode refuses live keys and live mode refuses sandbox keys',async()=>{
  for(const [o,code] of [[{JBH_STRIPE_SECRET_KEY:'sk_live_x'},'jbh_sandbox_key_required'],[{JBH_STRIPE_LIVE:'true'},'jbh_live_key_required']]){
    const h=jbhEnv(o);const r=await worker.fetch(post('/jbh/checkout',{items:[{sku:'JBH-BS-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
    assert.equal((await r.json()).error,code);assert.equal(h.calls.length,0);
  }
  assert.equal(JBH_LIVE_ACCOUNT,'acct_1TfbELRp7J40bCrl');
});

test('checkout needs the storefront key and calls Stripe only after it matches',async()=>{
  const h=jbhEnv();
  for(const headers of [{},{'x-jbh-storefront-key':'wrong'}]){
    const r=await worker.fetch(post('/jbh/checkout',{items:[{sku:'JBH-BS-14',quantity:1}]},{...headers,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
    assert.equal(r.status,401);
  }
  assert.equal(h.calls.length,0);
});

test('prices, totals and shipping come only from the server catalog',()=>{
  const env=jbhEnv().env;
  const a=priceOrder(env,{items:[{sku:'JBH-BS-14',quantity:1,unitAmount:1,price:1}]});
  assert.equal(a.subtotal,7500);assert.equal(a.shipping,0);assert.equal(a.total,7500);
  const b=priceOrder(env,{items:[{sku:'BRAZ-TRANS-CLO-DW-12',quantity:1}]});
  assert.equal(b.shipping,800);assert.equal(b.total,7700);
  assert.equal(priceOrder(env,{items:[{sku:'JBH-BS-14',quantity:1}],shipping:'express'}).shipping,1500);
  const merged=priceOrder(env,{items:[{sku:'JBH-BS-14',quantity:2},{sku:'JBH-BS-14',quantity:3}]});
  assert.deepEqual(merged.items.map(x=>[x.sku,x.quantity]),[['JBH-BS-14',5]]);
  for(const items of [[],[{sku:'JBH-BS-14',quantity:0}],[{sku:'JBH-BS-14',quantity:11}],[{sku:'JBH-BS-14',quantity:6},{sku:'JBH-BS-14',quantity:6}],[{sku:'JBH-BS-14',quantity:1.5}]])
    assert.throws(()=>priceOrder(env,{items}),{message:'invalid_items'});
  assert.throws(()=>priceOrder(env,{items:[{sku:'NOT-LISTED',quantity:1}]}),{message:'sku_not_available'});
});

test('storefront price agreement rejects drift before contacting Stripe',async()=>{
  const h=jbhEnv();
  const mismatch={items:[{sku:'JBH-BS-14',quantity:1}],expectedUnitAmounts:{'JBH-BS-14':7499}};
  const blocked=await worker.fetch(post('/jbh/checkout',mismatch,{...sf,'x-jbh-checkout-mode':'sandbox'}),h.env);
  assert.equal(blocked.status,409);
  assert.equal((await blocked.json()).error,'jbh_storefront_price_mismatch');
  assert.equal(h.calls.some(c=>c.path==='checkout/sessions'),false);
  const approved={items:[{sku:'JBH-BS-14',quantity:1}],expectedUnitAmounts:{'JBH-BS-14':7500}};
  const allowed=await worker.fetch(post('/jbh/checkout',approved,{...sf,'x-jbh-checkout-mode':'sandbox'}),h.env);
  assert.equal(allowed.status,200);
  assert.equal(h.calls.some(c=>c.path==='checkout/sessions'),true);
});

test('an unapproved or malformed catalog entry fails closed',()=>{
  const bad={...CATALOG,'JBH-X':{approved:false,name:'x',unitAmount:100,currency:'usd',vendor:'v1'}};
  assert.throws(()=>priceOrder(jbhEnv({JBH_CATALOG:JSON.stringify(bad)}).env,{items:[{sku:'JBH-BS-14',quantity:1}]}),{message:'jbh_catalog_invalid'});
  const eur={'JBH-BS-14':{...CATALOG['JBH-BS-14'],currency:'eur'}};
  assert.throws(()=>priceOrder(jbhEnv({JBH_CATALOG:JSON.stringify(eur)}).env,{items:[{sku:'JBH-BS-14',quantity:1}]}),{message:'jbh_catalog_invalid'});
});

test('checkout creates one Stripe session at server prices on the bound sandbox account',async()=>{
  const h=jbhEnv();
  const r=await worker.fetch(post('/jbh/checkout',{items:[{sku:'BRAZ-SEW-BW-10-12-14',quantity:1}],total:1},{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
  const body=await r.json();
  assert.equal(r.status,200);assert.match(body.orderId,/^jbho_/);assert.match(body.url,/^https:\/\/checkout\.stripe\.com\//);
  const create=h.calls.find(c=>c.path==='checkout/sessions');
  assert.equal(create.headers['Idempotency-Key'],`jbh-checkout-${body.orderId}`);
  assert.equal(create.body['line_items[0][price_data][unit_amount]'],'18900');
  assert.equal(create.body.mode,'payment');
  assert.equal(create.body['shipping_address_collection[allowed_countries][0]'],'US');
  assert.equal(create.body.success_url,`https://jussbeautifulhair.com/checkout/success?order=${body.orderId}`);
  const status=await worker.fetch(get(`/jbh/orders/${body.orderId}`,sf),h.env);
  assert.equal((await status.json()).status,'pending');
});

test('checkout refuses when the Stripe key belongs to a different account',async()=>{
  const h=jbhEnv();h.env.__accountId='acct_someone_else';
  const r=await worker.fetch(post('/jbh/checkout',{items:[{sku:'JBH-BS-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
  assert.equal(r.status,503);assert.equal((await r.json()).error,'jbh_stripe_account_mismatch');
  assert.equal(h.calls.some(c=>c.path==='checkout/sessions'),false);
});

test('webhook rejects bad signatures and live events',async()=>{
  const h=jbhEnv();
  assert.equal((await worker.fetch(await signed(completed('evt_1','cs_test_1'),'whsec_wrong'),h.env)).status,400);
  const live=await worker.fetch(await signed({...completed('evt_2','cs_test_1'),livemode:true}),h.env);
  assert.equal((await live.json()).error,'wrong_event_context');
});

test('Stripe webhook logs event metadata without customer payload fields',async()=>{
  const h=jbhEnv();const {sessionId}=await paidOrder(h);
  const entries=[];
  const originalInfo=console.info,originalWarn=console.warn;
  console.info=(...args)=>entries.push(args);
  console.warn=(...args)=>entries.push(args);
  try{
    const event=completed('evt_safe_log',sessionId,{
      payment_status:'paid',
      customer_details:{email:'buyer@example.test',phone:'+15555550100'},
      shipping_details:{name:'Test Buyer',address:{line1:'private street'}}
    });
    const response=await worker.fetch(await signed(event),h.env);
    assert.equal(response.status,200);
  }finally{
    console.info=originalInfo;console.warn=originalWarn;
  }
  const output=JSON.stringify(entries);
  assert.match(output,/evt_safe_log/);
  assert.match(output,/checkout\.session\.completed/);
  assert.match(output,/processed/);
  assert.doesNotMatch(output,/buyer@example\.test|private street|Test Buyer|15555550100/);
});

test('a verified paid session marks the order paid and queues it for the owner by vendor',async()=>{
  const h=jbhEnv();const {orderId,sessionId}=await paidOrder(h);
  const r=await worker.fetch(await signed(completed('evt_paid',sessionId,{payment_status:'paid'})),h.env);
  assert.deepEqual(await r.json(),{received:true});
  const order=await (await worker.fetch(get(`/jbh/orders/${orderId}`,sf),h.env)).json();
  assert.equal(order.status,'paid');assert.equal(order.total,18900+15000);
  assert.equal(JSON.stringify(order).includes('Test St'),false,'public order status carries no shipping PII');
  assert.equal(JSON.stringify(order).includes('buyer@example.test'),false);
  assert.equal((await worker.fetch(get('/jbh/fulfillment'),h.env)).status,401);
  const q=await (await worker.fetch(get('/jbh/fulfillment',{'x-jbh-owner-key':OWNER_KEY}),h.env)).json();
  assert.equal(q.queue.length,1);
  const f=q.queue[0];
  assert.equal(f.status,'awaiting_owner_dispatch');
  assert.deepEqual(Object.keys(f.vendors).sort(),['dropship-beauty','manual-procurement']);
  assert.equal(f.vendors['manual-procurement'][0].quantity,2);
  assert.equal(f.shipTo.address.postal_code,'21201');
});

test('duplicate and replayed paid events do not queue a second fulfillment',async()=>{
  const h=jbhEnv();const {sessionId}=await paidOrder(h);
  await worker.fetch(await signed(completed('evt_a',sessionId)),h.env);
  const dup=await worker.fetch(await signed(completed('evt_a',sessionId)),h.env);
  assert.equal((await dup.json()).duplicate,true);
  await worker.fetch(await signed({...completed('evt_b',sessionId),type:'checkout.session.async_payment_succeeded'}),h.env);
  const q=await (await worker.fetch(get('/jbh/fulfillment',{'x-jbh-owner-key':OWNER_KEY}),h.env)).json();
  assert.equal(q.queue.length,1);
});

test('the event payload is never trusted: provider readback must match the order',async()=>{
  for(const patch of [{amount_total:1},{amount_subtotal:1},{currency:'eur'},{client_reference_id:'jbho_other'},{livemode:true},{total_details:{amount_shipping:999}}]){
    const h=jbhEnv();const {orderId,sessionId}=await paidOrder(h);
    Object.assign(h.sessions.get(sessionId),patch);
    const r=await worker.fetch(await signed(completed('evt_m',sessionId,{payment_status:'paid',amount_total:33900})),h.env);
    assert.equal((await r.json()).reconciliation_required,true,JSON.stringify(patch));
    assert.equal((await (await worker.fetch(get(`/jbh/orders/${orderId}`,sf),h.env)).json()).status,'pending');
    const receipts=await h.book.state.storage.list({prefix:`receipt:${orderId}:`});
    assert.equal(receipts.size,1);
  }
});

test('an unpaid completed session waits; a session unknown to the order book is ignored',async()=>{
  const h=jbhEnv();const {orderId,sessionId}=await paidOrder(h);
  h.sessions.get(sessionId).payment_status='unpaid';
  await worker.fetch(await signed(completed('evt_u',sessionId)),h.env);
  assert.equal((await (await worker.fetch(get(`/jbh/orders/${orderId}`,sf),h.env)).json()).status,'pending');
  const other=await worker.fetch(await signed(completed('evt_x','cs_test_unknown')),h.env);
  assert.equal((await other.json()).ignored,true);
});

test('refunds and disputes hold dispatch and are never undone by a later paid event',async()=>{
  const h=jbhEnv();const {orderId,sessionId}=await paidOrder(h);
  await worker.fetch(await signed(completed('evt_p',sessionId)),h.env);
  await worker.fetch(await signed({id:'evt_r',livemode:false,type:'charge.refunded',data:{object:{id:'ch_1',payment_intent:'pi_test_1'}}}),h.env);
  assert.equal((await (await worker.fetch(get(`/jbh/orders/${orderId}`,sf),h.env)).json()).status,'refunded');
  await worker.fetch(await signed({...completed('evt_late',sessionId),type:'checkout.session.async_payment_succeeded'}),h.env);
  assert.equal((await (await worker.fetch(get(`/jbh/orders/${orderId}`,sf),h.env)).json()).status,'refunded');
  const q=await (await worker.fetch(get('/jbh/fulfillment',{'x-jbh-owner-key':OWNER_KEY}),h.env)).json();
  assert.equal(q.queue[0].status,'hold');assert.equal(q.queue[0].holdReason,'charge.refunded');

  const d=jbhEnv();const p=await paidOrder(d);
  await worker.fetch(await signed(completed('evt_p2',p.sessionId)),d.env);
  await worker.fetch(await signed({id:'evt_d',livemode:false,type:'charge.dispute.created',data:{object:{id:'dp_1',charge:'ch_1'}}}),d.env);
  assert.equal((await (await worker.fetch(get(`/jbh/orders/${p.orderId}`,sf),d.env)).json()).status,'disputed');
});

test('reconcileSession requires every load-bearing field',()=>{
  const order={id:'jbho_1',sessionId:'cs_test_1',currency:'usd',subtotal:100,total:900,shipping:800};
  const s={id:'cs_test_1',client_reference_id:'jbho_1',metadata:{jbh_order_id:'jbho_1'},mode:'payment',livemode:false,currency:'usd',amount_subtotal:100,amount_total:900,total_details:{amount_shipping:800}};
  assert.equal(reconcileSession(s,order),true);
  assert.equal(reconcileSession({...s,metadata:{jbh_order_id:'jbho_2'}},order),false);
  assert.equal(reconcileSession({...s,mode:'subscription'},order),false);
});

test('the hair lane leaves the subscription core untouched',async()=>{
  const h=jbhEnv();
  const r=await worker.fetch(new Request('https://pay.example/checkout',{method:'POST',body:'{}'}),h.env);
  assert.equal((await r.json()).error,'payments_disabled');
  assert.equal(h.calls.length,0);
});

// --- Review fixes (PR #8): retries, event order, partial refunds, dispatch, bounds.
const refunded=(id,chargeId='ch_1')=>({id,livemode:false,type:'charge.refunded',data:{object:{id:chargeId}}});
const disputed=(id,chargeId='ch_1')=>({id,livemode:false,type:'charge.dispute.created',data:{object:{id:'dp_1',charge:chargeId}}});
const orderStatus=async(h,id)=>(await (await worker.fetch(get(`/jbh/orders/${id}`,sf),h.env)).json()).status;
const queue=async h=>(await (await worker.fetch(get('/jbh/fulfillment',{'x-jbh-owner-key':OWNER_KEY}),h.env)).json()).queue;

test('a storefront retry with the same requestId reuses the order and the Stripe session',async()=>{
  const h=jbhEnv();const requestId=crypto.randomUUID();const body={requestId,items:[{sku:'JBH-BS-14',quantity:1}]};
  const a=await (await worker.fetch(post('/jbh/checkout',body,{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env)).json();
  const b=await (await worker.fetch(post('/jbh/checkout',body,{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env)).json();
  assert.equal(a.orderId,b.orderId);assert.equal(a.url,b.url);assert.equal(h.sessions.size,1);
  const reused=await worker.fetch(post('/jbh/checkout',{requestId,items:[{sku:'JBH-BS-14',quantity:2}]},{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
  assert.equal(reused.status,409);assert.equal((await reused.json()).error,'request_id_reused');
  const missing=await worker.fetch(post('/jbh/checkout',{requestId:'nope',items:[{sku:'JBH-BS-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
  assert.equal((await missing.json()).error,'request_id_required');
});

test('a retry after a lost Stripe response replays the same idempotency key, never a second session',async()=>{
  const h=jbhEnv();const requestId=crypto.randomUUID();const body={requestId,items:[{sku:'JBH-BS-14',quantity:1}]};
  const real=h.env.STRIPE_FETCH;let drop=true;
  h.env.STRIPE_FETCH=async(url,init)=>{const r=await real(url,init);if(drop&&String(url).endsWith('/checkout/sessions')){drop=false;return new Response('{}',{status:502});}return r;};
  assert.equal((await worker.fetch(post('/jbh/checkout',body,{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env)).status,502);
  const ok=await (await worker.fetch(post('/jbh/checkout',body,{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env)).json();
  assert.match(ok.url,/cs_test_1$/);assert.equal(h.sessions.size,1);
  const keys=h.calls.filter(c=>c.path==='checkout/sessions').map(c=>c.headers['Idempotency-Key']);
  assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);
});

test('a refund that arrives before the paid event is never lost and blocks dispatch',async()=>{
  const h=jbhEnv();const {orderId,sessionId}=await paidOrder(h);
  const r=await worker.fetch(await signed(refunded('evt_early')),h.env);
  assert.deepEqual(await r.json(),{received:true});
  assert.equal(await orderStatus(h,orderId),'refunded');
  await worker.fetch(await signed(completed('evt_late_paid',sessionId)),h.env);
  assert.equal(await orderStatus(h,orderId),'refunded');
  assert.equal((await queue(h)).length,0,'a refunded order must never reach the dispatch queue');
});

test('a dispute on an order whose paid step needed reconciliation is still recorded',async()=>{
  const h=jbhEnv();const {orderId,sessionId}=await paidOrder(h);
  h.sessions.get(sessionId).amount_total=1;
  await worker.fetch(await signed(completed('evt_mis',sessionId)),h.env);
  assert.equal(await orderStatus(h,orderId),'pending');
  await worker.fetch(await signed(disputed('evt_dsp')),h.env);
  assert.equal(await orderStatus(h,orderId),'disputed');
});

test('a partial refund is recorded as partial, and a dispute is never hidden by a refund',async()=>{
  const h=jbhEnv();const {orderId,sessionId}=await paidOrder(h);
  await worker.fetch(await signed(completed('evt_ok',sessionId)),h.env);
  h.charge.refunded=false;
  await worker.fetch(await signed(refunded('evt_part')),h.env);
  assert.equal(await orderStatus(h,orderId),'partially_refunded');
  assert.equal((await queue(h))[0].status,'hold');
  await worker.fetch(await signed(disputed('evt_dsp2')),h.env);
  h.charge.refunded=true;
  await worker.fetch(await signed(refunded('evt_full')),h.env);
  assert.equal(await orderStatus(h,orderId),'disputed');
});

test('the owner marks an order dispatched, which removes it from the queue exactly once',async()=>{
  const h=jbhEnv();const {orderId,sessionId}=await paidOrder(h);
  await worker.fetch(await signed(completed('evt_q',sessionId)),h.env);
  const path=`/jbh/fulfillment/${orderId}/dispatched`;
  assert.equal((await worker.fetch(post(path,{note:'DSB order 123'}),h.env)).status,401);
  const r=await worker.fetch(post(path,{note:'DSB order 123'},{'x-jbh-owner-key':OWNER_KEY}),h.env);
  assert.deepEqual(await r.json(),{id:orderId,status:'dispatched'});
  assert.equal((await queue(h)).length,0);
  assert.equal((await worker.fetch(post(path,{},{'x-jbh-owner-key':OWNER_KEY}),h.env)).status,409);
  await worker.fetch(await signed(refunded('evt_after')),h.env);
  assert.equal(await orderStatus(h,orderId),'refunded');
  assert.equal((await h.book.state.storage.list({prefix:`receipt:${orderId}:`})).size,1,'a refund after dispatch leaves an owner receipt');
});

test('an unknown shipping choice is rejected, not silently charged as standard',async()=>{
  const env=jbhEnv().env;
  for(const shipping of ['Express','overnight',1,null])assert.throws(()=>priceOrder(env,{items:[{sku:'JBH-BS-14',quantity:1}],shipping}),{message:'invalid_shipping'});
});

test('an oversized webhook body without Content-Length is refused before buffering it whole',async()=>{
  const h=jbhEnv();
  const big=new ReadableStream({start(c){for(let i=0;i<70;i++)c.enqueue(new TextEncoder().encode('x'.repeat(4096)));c.close();}});
  const r=await worker.fetch(new Request('https://pay.example/jbh/webhook',{method:'POST',body:big,duplex:'half',headers:{'stripe-signature':'t=1,v1='+'0'.repeat(64)}}),h.env);
  assert.equal(r.status,413);
});


test('sandbox checkout fails closed until the private receipt contract is configured',async()=>{
  const missing=jbhEnv({JBH_JUSSPAY_RECEIPTS_ENABLED:undefined,JBH_JUSSPAY_RECEIPT_SECRET:undefined,JBH_PRIVATE_WORKER:undefined});
  const blocked=await worker.fetch(post('/jbh/checkout',{items:[{sku:'JBH-BS-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':'sandbox'}),missing.env);
  assert.equal(blocked.status,503);
  assert.equal((await blocked.json()).error,'jbh_private_receipt_not_configured');
  assert.equal(missing.calls.length,0,'no Stripe call before private receipt configuration');
});

test('sandbox private receipt secret cannot reuse storefront or other authority credentials',async()=>{
  const reused=jbhEnv({JBH_JUSSPAY_RECEIPT_SECRET:STOREFRONT_KEY});
  const blocked=await worker.fetch(post('/jbh/checkout',{items:[{sku:'JBH-BS-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':'sandbox'}),reused.env);
  assert.equal(blocked.status,503);
  assert.equal((await blocked.json()).error,'jbh_private_receipt_not_configured');
  assert.equal(reused.calls.length,0,'no Stripe call when receipt secret reuses storefront authority');
});

test('private sandbox receipt is signed, retryable and sent only once after verified payment',async()=>{
  const deliveries=[];
  let unavailable=true;
  const h=jbhEnv({
    JBH_JUSSPAY_RECEIPTS_ENABLED:'true',
    JBH_JUSSPAY_RECEIPT_SECRET:'r'.repeat(40),
    JBH_PRIVATE_WORKER:{fetch:async request=>{
      const raw=await request.text();
      deliveries.push({raw,signature:request.headers.get('x-jbh-jusspay-signature')});
      return unavailable?new Response('{}',{status:503}):Response.json(sandboxReceiptAck(JSON.parse(raw)));
    }}
  });
  const {orderId,sessionId}=await paidOrder(h);
  assert.equal(deliveries.length,0);
  await worker.fetch(await signed(completed('evt_private_paid',sessionId)),h.env);
  assert.equal(deliveries.length,1);
  const receipt=JSON.parse(deliveries[0].raw);
  assert.deepEqual(receipt,{eventId:'evt_private_paid',livemode:false,orderId,paymentIntentId:'pi_test_1',state:'awaiting_owner_dispatch'});
  assert.match(deliveries[0].signature,/^[0-9a-f]{64}$/);
  unavailable=false;
  await worker.fetch(await signed(completed('evt_private_paid',sessionId)),h.env);
  assert.equal(deliveries.length,2);
  await worker.fetch(await signed(completed('evt_private_paid',sessionId)),h.env);
  assert.equal(deliveries.length,2);
});

test('sandbox private receipt retry alarm recovers a transient receiver failure',async()=>{
  let sends=0;let alarm=null;
  const h=jbhEnv({JBH_PRIVATE_WORKER:{fetch:async request=>{
    sends++;
    if(sends===1)return new Response('{}',{status:503});
    return Response.json(sandboxReceiptAck(await request.json()));
  }}});
  const storage=h.book.state.storage;
  storage.getAlarm=async()=>alarm;storage.setAlarm=async t=>{alarm=t;};storage.deleteAlarm=async()=>{alarm=null;};
  const {orderId,sessionId}=await paidOrder(h);
  const event=completed('evt_private_sandbox_alarm',sessionId);
  assert.equal((await worker.fetch(await signed(event),h.env)).status,200);
  assert.equal((await storage.get('private-receipt:'+orderId)).delivered,false);
  assert.equal(typeof alarm,'number');
  await h.book.alarm();
  assert.equal(sends,2);
  assert.equal((await storage.get('private-receipt:'+orderId)).delivered,true);
  assert.equal(await storage.get('private-pending:'+orderId),undefined);
});

test('refund hold blocks replay delivery of a pending private receipt',async()=>{
  const deliveries=[];
  const h=jbhEnv({
    JBH_JUSSPAY_RECEIPTS_ENABLED:'true',
    JBH_JUSSPAY_RECEIPT_SECRET:'r'.repeat(40),
    JBH_PRIVATE_WORKER:{fetch:async request=>{deliveries.push(JSON.parse(await request.text()));return new Response('{}',{status:503});}}
  });
  const {sessionId}=await paidOrder(h);
  await worker.fetch(await signed(completed('evt_hold_paid',sessionId)),h.env);
  assert.deepEqual(deliveries.map(x=>x.state),['awaiting_owner_dispatch']);
  await worker.fetch(await signed(refunded('evt_hold_refund')),h.env);
  await worker.fetch(await signed(completed('evt_hold_paid',sessionId)),h.env);
  assert.deepEqual(deliveries.map(x=>x.state),['awaiting_owner_dispatch','refunded','refunded']);
});


test('signed refund hold is forwarded and replay does not duplicate a delivered hold',async()=>{
  const deliveries=[];
  const h=jbhEnv({
    JBH_JUSSPAY_RECEIPTS_ENABLED:'true',
    JBH_JUSSPAY_RECEIPT_SECRET:'r'.repeat(40),
    JBH_PRIVATE_WORKER:{fetch:async request=>{const payload=await request.json();deliveries.push(payload);return Response.json(sandboxReceiptAck(payload));}}
  });
  const {orderId,sessionId}=await paidOrder(h);
  await worker.fetch(await signed(completed('evt_hold_first',sessionId)),h.env);
  await worker.fetch(await signed(refunded('evt_hold_second')),h.env);
  assert.deepEqual(deliveries.map(x=>x.state),['awaiting_owner_dispatch','refunded']);
  assert.equal(deliveries[1].orderId,orderId);
  await worker.fetch(await signed(refunded('evt_hold_second')),h.env);
  assert.equal(deliveries.length,2);
});


test('sandbox delivery rejects a generic or misbound HTTP 200 and retries until exact receipt acknowledgment',async()=>{
  let attempts=0;
  const received=[];
  const h=jbhEnv({JBH_PRIVATE_WORKER:{fetch:async request=>{
    const payload=await request.json();received.push(payload);attempts++;
    if(attempts===1)return Response.json({received:true});
    if(attempts===2)return Response.json(sandboxReceiptAck(payload,{eventId:'evt_wrong'}));
    return Response.json(sandboxReceiptAck(payload));
  }}});
  const {orderId,sessionId}=await paidOrder(h);
  const event=completed('evt_sandbox_ack',sessionId);
  await worker.fetch(await signed(event),h.env);
  assert.equal((await h.book.state.storage.get('private-receipt:'+orderId)).delivered,false);
  await worker.fetch(await signed(event),h.env);
  assert.equal((await h.book.state.storage.get('private-receipt:'+orderId)).delivered,false);
  await worker.fetch(await signed(event),h.env);
  const stored=await h.book.state.storage.get('private-receipt:'+orderId);
  assert.equal(stored.delivered,true);
  assert.equal(stored.receiverState,'awaiting_owner_review');
  assert.equal(attempts,3);
  assert.deepEqual(received[0],received[1]);
  assert.deepEqual(received[1],received[2]);
});


test('sandbox receipt rejects oversized and malformed UTF-8 acknowledgments before accepting a bounded exact retry',async()=>{
  let attempts=0;
  const h=jbhEnv({JBH_PRIVATE_WORKER:{fetch:async request=>{
    const payload=await request.json();attempts++;
    const ack=sandboxReceiptAck(payload);
    if(attempts===1)return Response.json({...ack,padding:'x'.repeat(4096)});
    if(attempts===2)return new Response(Buffer.concat([
      Buffer.from(JSON.stringify(ack).slice(0,-1)+',"padding":"'),
      Buffer.from([255]),Buffer.from('"}')
    ]),{headers:{'content-type':'application/json'}});
    return Response.json(ack);
  }}});
  const {orderId,sessionId}=await paidOrder(h);
  const event=completed('evt_sandbox_bounded_ack',sessionId);
  for(let i=0;i<2;i++){
    await worker.fetch(await signed(event),h.env);
    assert.equal((await h.book.state.storage.get('private-receipt:'+orderId)).delivered,false);
  }
  await worker.fetch(await signed(event),h.env);
  const stored=await h.book.state.storage.get('private-receipt:'+orderId);
  assert.equal(stored.delivered,true);
  assert.equal(stored.receiverState,'awaiting_owner_review');
  assert.equal(attempts,3);
});

// Live-mode behavior is tested only with fake provider responses. No real Stripe calls.
async function signedReadinessFixture(probe,secret='live-fixture-'+ 'r'.repeat(40)){
  const body={schema:probe.schema,livemode:true,configured:true,checkoutAuthority:'approved-v3',coreReleaseSha:probe.coreReleaseSha,nonce:probe.nonce,releaseSha:'a'.repeat(40)};
  const raw=JSON.stringify(body),enc=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sig=[...new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode('jbh-readiness-response@v3\n'+raw)))].map(x=>x.toString(16).padStart(2,'0')).join('');
  return new Response(raw,{headers:{'content-type':'application/json','x-jbh-response-signature':sig}});
}
const liveEnv=(overrides={})=>jbhEnv({
  RELEASE_SHA:'b'.repeat(40),
  JBH_PRIVATE_LIVE_RECEIPTS_ENABLED:'true',
  JBH_PRIVATE_LIVE_RECEIPT_SECRET:'live-fixture-'+ 'r'.repeat(40),
  JBH_STRIPE_LIVE:'true',JBH_STRIPE_SECRET_KEY:'sk_live_FAKE',
  JBH_FOUNDER_LIVE_APPROVAL:'approved-v1',JBH_LIVE_EMERGENCY_STATE:'clear-v1',
  // Fake receipts exist only in the test provider harness, never production.
  JBH_VENDOR_SALES_AUTHORITY:JSON.stringify({
    'dropship-beauty':{enabled:true,mode:'verified-owner-handoff',
      evidenceRef:'test:inventory:receipt-12345678',ownerReceiptRef:'test:handoff:receipt-12345678',
      ownerHandoffVerified:true,verifiedAt:Date.now(),
      skus:['BRAZ-SEW-BW-10-12-14','BRAZ-TRANS-CLO-DW-12']}
  }),
  ...overrides,
  JBH_PRIVATE_WORKER:overrides.JBH_PRIVATE_WORKER===null?null:{fetch:async request=>{
    const path=new URL(request.url).pathname;
    if(path==='/internal/jusspay/live/readiness'){
      const probe=await request.json();
      if(overrides.__privateReadinessResponse)return overrides.__privateReadinessResponse(probe);
      return signedReadinessFixture(probe,overrides.JBH_PRIVATE_LIVE_RECEIPT_SECRET);
    }
    if(overrides.JBH_PRIVATE_WORKER?.fetch)return overrides.JBH_PRIVATE_WORKER.fetch(request);
    const p=await request.json();
    return Response.json({schema:'jbh-private/jusspay-live-receipt@v1',received:true,livemode:true,orderId:p.orderId,eventId:p.eventId,state:p.state==='awaiting_owner_dispatch'?'awaiting_owner_review':'hold',duplicate:false});
  }}
});



test('vendor adapters distinguish Faire stocked inventory, Dropship Beauty handoff, DSers and manual procurement',()=>{
  const adapters=jbhVendorAdapters();
  assert.equal(adapters['faire'].handoff,'owner-warehouse-fulfillment');
  assert.equal(adapters['faire'].autoDispatch,false);
  assert.equal(adapters['dropship-beauty'].handoff,'dropship-beauty-shopify-app');
  assert.equal(adapters['dsers'].handoff,'dsers-connected-channel-or-csv');
  assert.equal(adapters['manual-procurement'].handoff,'owner-fulfillment');
  const plans=vendorOwnerPlan({'faire':[{sku:'FAIRE-01',quantity:2}],
    'dropship-beauty':[{sku:'BRAZ-SEW-BW-10-12-14',quantity:1}],
    'supplier-unknown':[{sku:'ACME-01',quantity:1}]});
  assert.equal(plans[0].action,'owner_review');
  assert.equal(plans[0].autoDispatch,false);
  assert.match(plans[0].note,/never dropship/);
  assert.equal(plans[2].action,'quarantine');
});

test('owner-only vendor adapter view contains no supplier credentials or public dispatch action',async()=>{
  const h=jbhEnv();
  const unauth=await worker.fetch(get('/jbh/vendor-adapters'),h.env);
  assert.equal(unauth.status,401);
  const allowed=await worker.fetch(get('/jbh/vendor-adapters',{'x-jbh-owner-key':OWNER_KEY}),h.env);
  assert.equal(allowed.status,200);
  const response=await allowed.json();
  assert.equal(response.dispatchEnabled,false);
  assert.equal(response.adapters.faire.kind,'wholesale-stock');
  assert.equal(response.adapters.dsers.autoDispatch,false);
  assert.equal(JSON.stringify(response).includes('sk_test_'),false);
});

test('owner can inspect vendor adapters with charging disabled and no Stripe configuration',async()=>{
  const h=jbhEnv({JBH_ORDERS_ENABLED:'false',JBH_STRIPE_SECRET_KEY:undefined,JBH_STRIPE_WEBHOOK_SECRET:undefined});
  h.env.JBH_ORDERS=undefined;
  const anonymous=await worker.fetch(get('/jbh/vendor-adapters'),h.env);
  assert.equal(anonymous.status,401);
  const wrong=await worker.fetch(get('/jbh/vendor-adapters',{'x-jbh-owner-key':'not-the-owner'}),h.env);
  assert.equal(wrong.status,401);
  const authorized=await worker.fetch(get('/jbh/vendor-adapters',{'x-jbh-owner-key':OWNER_KEY}),h.env);
  assert.equal(authorized.status,200);
  const result=await authorized.json();
  assert.equal(result.ordersEnabled,false);
  assert.equal(result.dispatchEnabled,false);
  assert.equal(result.adapters.faire.kind,'wholesale-stock');
  assert.equal(h.calls.length,0,'inspection must never contact Stripe');
  const checkout=await worker.fetch(post('/jbh/checkout',{items:[{sku:'JBH-BS-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
  assert.equal(checkout.status,503,'readiness inspection must not enable charges');
});

test('vendor adapter inspection refuses absent owner secret even if payment is disabled',async()=>{
  const h=jbhEnv({JBH_ORDERS_ENABLED:'false',JBH_OWNER_KEY:undefined});
  const response=await worker.fetch(get('/jbh/vendor-adapters',{'x-jbh-owner-key':OWNER_KEY}),h.env);
  assert.equal(response.status,401);
  assert.equal(h.calls.length,0);
});

test('live vendor authority fails closed before contacting Stripe on unverified channels, unsupported suppliers and Faire dropshipping',async()=>{
  const sku='BRAZ-SEW-BW-10-12-14';
  const item={sku,vendor:'dropship-beauty'};
  assert.throws(()=>liveVendorAuthority({},[item]),{message:'jbh_vendor_authority_required'});
  const h=liveEnv({JBH_VENDOR_SALES_AUTHORITY:'{}'});
  const unauthorized=await worker.fetch(post('/jbh/checkout',{items:[{sku,quantity:1}]},{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
  assert.equal(unauthorized.status,503);
  assert.equal((await unauthorized.json()).error,'jbh_vendor_not_verified');
  assert.equal(h.calls.length,0,'unverified supplier must be stopped before Stripe');

  const manual=liveEnv();
  const restricted=await worker.fetch(post('/jbh/checkout',{items:[{sku:'JBH-BS-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':manual.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),manual.env);
  assert.equal((await restricted.json()).error,'jbh_vendor_not_verified');
  assert.equal(manual.calls.length,0);
  const faire=liveEnv();
  const stocked={enabled:true,mode:'stocked-on-hand',evidenceRef:'test:faire:receipt-12345678',
    verifiedAt:Date.now(),skus:['FAIRE-01']};
  faire.env.JBH_VENDOR_SALES_AUTHORITY=JSON.stringify({'faire':stocked});
  assert.throws(()=>liveVendorAuthority(faire.env,[{sku:'FAIRE-01',vendor:'faire'}]),{message:'jbh_local_stock_reservation_required'});
  assert.throws(()=>liveVendorAuthority(faire.env,[{sku:'NEW-01',vendor:'unverified-supplier'}]),{message:'jbh_vendor_unsupported'});
});

test('live checkout is disabled independently until the founder approval switch is set',async()=>{
  const h=liveEnv({JBH_FOUNDER_LIVE_APPROVAL:undefined});
  const r=await worker.fetch(post('/jbh/checkout',{items:[{sku:'JBH-BS-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
  assert.equal(r.status,503);assert.equal((await r.json()).error,'jbh_live_not_approved');
  assert.equal(h.calls.length,0,'approval failure must precede provider calls');
});

test('live Stripe key must authenticate as Beauty Co before any session is created',async()=>{
  const h=liveEnv();h.env.__accountId='acct_wrong_merchant';
  const r=await worker.fetch(post('/jbh/checkout',{items:[{sku:'BRAZ-SEW-BW-10-12-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
  assert.equal(r.status,503);assert.equal((await r.json()).error,'jbh_stripe_account_mismatch');
  assert.equal(h.calls.some(c=>c.path==='checkout/sessions'),false);
});

test('approved live checkout uses separate order storage and accepts only signed live paid sessions',async()=>{
  const h=liveEnv(),names=[];
  h.env.JBH_ORDERS={idFromName:n=>{names.push(n);return n;},get:()=>h.book};
  const {orderId,sessionId}=await paidOrder(h);
  assert.match(sessionId,/^cs_live_/);
  assert.deepEqual([...new Set(names)],['live:jbh-orders']);
  const testEvent=await worker.fetch(await signed(completed('evt_live_wrong_mode',sessionId)),h.env);
  assert.equal((await testEvent.json()).error,'wrong_event_context');
  const response=await worker.fetch(await signed({...completed('evt_live_paid',sessionId),livemode:true}),h.env);
  assert.deepEqual(await response.json(),{received:true});
  assert.equal(await orderStatus(h,orderId),'paid');
  assert.equal((await queue(h)).length,1);
});

test('live provider readback refuses a mismatched test session and leaves order pending',async()=>{
  const h=liveEnv();const {orderId,sessionId}=await paidOrder(h);
  h.sessions.get(sessionId).livemode=false;
  const r=await worker.fetch(await signed({...completed('evt_live_mismatch',sessionId),livemode:true}),h.env);
  assert.equal((await r.json()).reconciliation_required,true);
  assert.equal(await orderStatus(h,orderId),'pending');
});

test('revoking checkout approval does not drop webhooks for previously created live orders',async()=>{
  const h=liveEnv();const {orderId,sessionId}=await paidOrder(h);
  h.env.JBH_LIVE_EMERGENCY_STATE='halt-v1';
  const r=await worker.fetch(await signed({...completed('evt_live_after_pause',sessionId),livemode:true}),h.env);
  assert.deepEqual(await r.json(),{received:true});
  assert.equal(await orderStatus(h,orderId),'paid');
  const blocked=await worker.fetch(post('/jbh/checkout',{items:[{sku:'JBH-BS-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
  assert.equal((await blocked.json()).error,'jbh_live_not_approved');
});

test('live paid orders forward a signed live-only receipt to the isolated private endpoint',async()=>{
  const delivered=[];
  const h=liveEnv({
    JBH_JUSSPAY_RECEIPTS_ENABLED:'true',JBH_JUSSPAY_RECEIPT_SECRET:'r'.repeat(40),
    JBH_PRIVATE_WORKER:{async fetch(request){delivered.push(request);const p=await request.clone().json();return Response.json({schema:'jbh-private/jusspay-live-receipt@v1',received:true,livemode:true,orderId:p.orderId,eventId:p.eventId,state:'awaiting_owner_review',duplicate:false});}}
  });
  const {orderId,sessionId}=await paidOrder(h);
  const r=await worker.fetch(await signed({...completed('evt_live_private',sessionId),livemode:true}),h.env);
  assert.deepEqual(await r.json(),{received:true});
  assert.equal(await orderStatus(h,orderId),'paid');
  assert.equal(delivered.length,1);
  assert.equal(new URL(delivered[0].url).pathname,'/internal/jusspay/live/paid-receipt');
  const payload=await delivered[0].json();
  assert.equal(payload.livemode,true);
  assert.equal(payload.orderId,orderId);
  assert.equal(payload.state,'awaiting_owner_dispatch');
  assert.equal(delivered[0].headers.get('x-jbh-jusspay-signature').length,64);
});

test('live refund enters hold without automatic vendor dispatch',async()=>{
  const h=liveEnv();const {orderId,sessionId}=await paidOrder(h);
  await worker.fetch(await signed({...completed('evt_live_ok',sessionId),livemode:true}),h.env);
  const r=await worker.fetch(await signed({...refunded('evt_live_refund'),livemode:true}),h.env);
  assert.deepEqual(await r.json(),{received:true});
  assert.equal(await orderStatus(h,orderId),'refunded');
  assert.equal((await queue(h))[0].status,'hold');
});

test('live readiness checks approved vendor handoff before contacting Stripe',async()=>{
  const sku='BRAZ-SEW-BW-10-12-14';
  const h=liveEnv({
    JBH_VENDOR_SALES_AUTHORITY:'{}',
    JBH_CATALOG:JSON.stringify({[sku]:CATALOG[sku]})
  });
  const r=await worker.fetch(get('/jbh/health',sf),h.env);
  assert.equal(r.status,503);
  assert.equal((await r.json()).error,'jbh_vendor_not_verified');
  assert.equal(h.calls.length,0,'health must not call Stripe when vendor handoff is unverified');
});

test('live readiness confirms the Beauty Co account without creating a Checkout Session',async()=>{
  const sku='BRAZ-SEW-BW-10-12-14';
  const h=liveEnv({JBH_CATALOG:JSON.stringify({[sku]:CATALOG[sku]})});
  const r=await worker.fetch(get('/jbh/health',sf),h.env);
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{ready:true,mode:'live',chargesEnabled:true,unitAmounts:{'BRAZ-SEW-BW-10-12-14':18900}});
  assert.deepEqual(h.calls.map(c=>c.path),['account']);
});


test('live checkout and health refuse an inaccessible owner fulfillment queue before Stripe',async()=>{
  const h=liveEnv({JBH_OWNER_KEY:undefined});
  const health=await worker.fetch(get('/jbh/health',sf),h.env);
  assert.equal(health.status,503);
  assert.equal((await health.json()).error,'jbh_owner_queue_unavailable');
  const checkout=await worker.fetch(post('/jbh/checkout',{items:[{sku:'BRAZ-SEW-BW-10-12-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
  assert.equal(checkout.status,503);
  assert.equal((await checkout.json()).error,'jbh_owner_queue_unavailable');
  assert.equal(h.calls.length,0,'no Stripe calls without owner fulfillment access');
});

test('owner launch preflight reports configuration without opening a payment session',async()=>{
  const sku='BRAZ-SEW-BW-10-12-14';
  const h=liveEnv({JBH_FOUNDER_LIVE_APPROVAL:undefined,JBH_CATALOG:JSON.stringify({[sku]:CATALOG[sku]})});
  const r=await worker.fetch(get('/jbh/launch-readiness',{'x-jbh-owner-key':OWNER_KEY}),h.env);
  assert.equal(r.status,200);
  const body=await r.json();
  assert.equal(body.readOnly,true);
  assert.equal(body.configurationComplete,true);
  assert.equal(body.founderChargesApproved,false);
  assert.equal(body.providerVerified,false);
  assert.equal(body.checks.vendorEvidenceContractValid,true);
  assert.equal(h.calls.length,0,'read-only preflight must never call Stripe');
});

test('owner launch preflight is private, GET-only and fail-closed',async()=>{
  const h=liveEnv();
  const denied=await worker.fetch(get('/jbh/launch-readiness'),h.env);
  assert.equal(denied.status,401);
  const wrong=await worker.fetch(get('/jbh/launch-readiness',{'x-jbh-owner-key':'wrong'}),h.env);
  assert.equal(wrong.status,401);
  const method=await worker.fetch(post('/jbh/launch-readiness',{}, {'x-jbh-owner-key':OWNER_KEY}),h.env);
  assert.equal(method.status,405);
  assert.equal(h.calls.length,0);
});

test('owner launch preflight identifies missing vendor proof and catalog without provider calls',async()=>{
  const sku='BRAZ-SEW-BW-10-12-14';
  const h=liveEnv({JBH_CATALOG:JSON.stringify({[sku]:CATALOG[sku]}),JBH_VENDOR_SALES_AUTHORITY:'{}'});
  const bad=await worker.fetch(get('/jbh/launch-readiness',{'x-jbh-owner-key':OWNER_KEY}),h.env);
  assert.equal(bad.status,200);
  const missingVendor=await bad.json();
  assert.equal(missingVendor.configurationComplete,false);
  assert.equal(missingVendor.checks.vendorEvidenceContractValid,false);
  h.env.JBH_CATALOG='{}';
  const empty=await worker.fetch(get('/jbh/launch-readiness',{'x-jbh-owner-key':OWNER_KEY}),h.env);
  assert.equal(empty.status,200);
  assert.equal((await empty.json()).checks.approvedCatalogConfigured,false);
  assert.equal(h.calls.length,0);
});

test('read-only private bridge can view fulfillment but cannot dispatch or invoke other owner APIs',async()=>{
  const bridgeKey='bridge_'+('c'.repeat(48));
  const h=jbhEnv({JBH_OWNER_BRIDGE_KEY:bridgeKey});
  const {orderId,sessionId}=await paidOrder(h);
  const paid=await worker.fetch(await signed(completed('evt_bridge_read',sessionId)),h.env);
  assert.equal(paid.status,200);
  const header={'x-jbh-owner-key':bridgeKey};
  const before=h.calls.length;
  const read=await worker.fetch(get('/jbh/fulfillment',header),h.env);
  assert.equal(read.status,200);
  const body=await read.json();
  assert.equal(body.queue.length,1);
  assert.equal(body.queue[0].orderId,orderId);
  assert.equal(h.calls.length,before,'bridge read makes no Stripe API calls');

  const dispatch=await worker.fetch(post('/jbh/fulfillment/'+orderId+'/dispatched',{note:'not allowed'},header),h.env);
  assert.equal(dispatch.status,401);
  assert.equal((await dispatch.json()).error,'owner_key_required');
  for(const path of ['/jbh/preflight','/jbh/launch-readiness','/jbh/vendor-adapters']){
    const denied=await worker.fetch(get(path,header),h.env);
    assert.equal(denied.status,401,'bridge may not access '+path);
  }
  const original=await worker.fetch(get('/jbh/fulfillment',{'x-jbh-owner-key':OWNER_KEY}),h.env);
  assert.equal(original.status,200);
  const allowed=await worker.fetch(post('/jbh/fulfillment/'+orderId+'/dispatched',{}, {'x-jbh-owner-key':OWNER_KEY}),h.env);
  assert.equal(allowed.status,200);
});
test('missing, short, wrong or deprovisioned bridge keys do not grant fulfillment access',async()=>{
  const valid='s'.repeat(48);
  const h=jbhEnv({JBH_OWNER_BRIDGE_KEY:undefined});
  const validHeader={'x-jbh-owner-key':valid};
  for(const configured of [undefined,'', 'short',null]){
    h.env.JBH_OWNER_BRIDGE_KEY=configured;
    const r=await worker.fetch(get('/jbh/fulfillment',validHeader),h.env);
    assert.equal(r.status,401);
  }
  h.env.JBH_OWNER_BRIDGE_KEY=valid;
  assert.equal((await worker.fetch(get('/jbh/fulfillment',{'x-jbh-owner-key':'wrong'}),h.env)).status,401);
  assert.equal((await worker.fetch(get('/jbh/fulfillment',validHeader),h.env)).status,200);
  h.env.JBH_OWNER_BRIDGE_KEY=undefined;
  assert.equal((await worker.fetch(get('/jbh/fulfillment',validHeader),h.env)).status,401);
  assert.equal((await worker.fetch(get('/jbh/fulfillment',{'x-jbh-owner-key':OWNER_KEY}),h.env)).status,200);
});

test('verified live payment creates durable customer confirmation and retries with the same provider key',async()=>{
  const calls=[];
  const h=liveEnv({JBH_CONFIRMATIONS_ENABLED:'true',JBH_CONFIRMATION_FROM:'orders@jussbeautifulhair.com',JBH_RESEND_API_KEY:'re_test_fixture',JBH_EMAIL_FETCH:async(url,init)=>{
    calls.push({url,headers:init.headers,body:JSON.parse(init.body)});
    return calls.length===1?new Response('',{status:503}):Response.json({id:'email_fixture'});
  }});
  const storage=h.book.state.storage;
  let alarm=null;storage.getAlarm=async()=>alarm;storage.setAlarm=async t=>{alarm=t;};storage.deleteAlarm=async()=>{alarm=null;};
  const {orderId,sessionId}=await paidOrder(h);
  assert.equal(await storage.get('confirmation:'+orderId),undefined);
  const event={...completed('evt_confirm_paid',sessionId),livemode:true};
  assert.equal((await worker.fetch(await signed(event),h.env)).status,200);
  assert.equal((await storage.get('confirmation:'+orderId)).status,'pending');
  assert.equal(calls.length,0);
  assert.equal(typeof alarm,'number');
  await h.book.alarm();
  assert.equal(calls.length,1);
  const job=await storage.get('confirmation:'+orderId);
  assert.equal(job.status,'pending');
  await storage.put('confirmation:'+orderId,{...job,nextAttemptAt:0});
  await h.book.alarm();
  assert.equal(calls.length,2);
  assert.equal(calls[0].headers['Idempotency-Key'],calls[1].headers['Idempotency-Key']);
  assert.deepEqual(calls[0].body,calls[1].body);
  assert.equal(calls[1].body.to[0],'buyer@example.test');
  assert.match(calls[1].body.text,/payment received/i);
  assert.equal((await storage.get('confirmation:'+orderId)).status,'provider_accepted');
  assert.equal((await worker.fetch(await signed(event),h.env)).status,200);
  await h.book.alarm();
  assert.equal(calls.length,2);
});

test('sandbox does not send customer email, even with live confirmation settings',async()=>{
  const h=jbhEnv({JBH_CONFIRMATIONS_ENABLED:'true',JBH_CONFIRMATION_FROM:'orders@jussbeautifulhair.com',JBH_RESEND_API_KEY:'re_test_fixture',JBH_EMAIL_FETCH:()=>{throw Error('sandbox must not send')}});
  const {orderId,sessionId}=await paidOrder(h);
  assert.equal((await worker.fetch(await signed(completed('evt_confirm_test',sessionId)),h.env)).status,200);
  assert.equal(await h.book.state.storage.get('confirmation:'+orderId),undefined);
});

test('refund before confirmation processing holds the job without contacting email provider',async()=>{
  let sends=0;let alarm=null;
  const h=liveEnv({JBH_CONFIRMATIONS_ENABLED:'true',JBH_CONFIRMATION_FROM:'orders@jussbeautifulhair.com',JBH_RESEND_API_KEY:'re_fixture',JBH_EMAIL_FETCH:async()=>{sends++;return Response.json({id:'fake'});}});
  const storage=h.book.state.storage;
  storage.getAlarm=async()=>alarm;storage.setAlarm=async t=>{alarm=t;};storage.deleteAlarm=async()=>{alarm=null;};
  const {orderId,sessionId}=await paidOrder(h);
  await worker.fetch(await signed({...completed('evt_confirm_hold_paid',sessionId),livemode:true}),h.env);
  assert.equal((await worker.fetch(await signed({...refunded('evt_confirm_hold_refund'),livemode:true}),h.env)).status,200);
  await h.book.alarm();
  assert.equal(sends,0);
  assert.equal((await storage.get('confirmation:'+orderId)).status,'held');
});
test('confirmation remains pending with sender disabled and cannot send',async()=>{
  const h=liveEnv({JBH_CONFIRMATIONS_ENABLED:'false',JBH_EMAIL_FETCH:()=>{throw Error('not authorized')}});
  const {orderId,sessionId}=await paidOrder(h);
  assert.equal((await worker.fetch(await signed({...completed('evt_confirm_disabled',sessionId),livemode:true}),h.env)).status,200);
  assert.equal((await h.book.state.storage.get('confirmation:'+orderId)).status,'pending');
  await h.book.alarm();
  assert.equal((await h.book.state.storage.get('confirmation:'+orderId)).attempts,0);
});

test('live private receipt rejects generic success and retries until exact durable acknowledgment',async()=>{
  let attempts=0;const received=[];
  const h=liveEnv({
    JBH_PRIVATE_LIVE_RECEIPTS_ENABLED:'true',JBH_PRIVATE_LIVE_RECEIPT_SECRET:'live-'+ 'r'.repeat(40),
    JBH_PRIVATE_WORKER:{fetch:async req=>{const p=await req.json();received.push(p);attempts++;
      if(attempts===1)return Response.json({received:true});
      return Response.json({schema:'jbh-private/jusspay-live-receipt@v1',received:true,livemode:true,orderId:p.orderId,eventId:p.eventId,state:'awaiting_owner_review',duplicate:false});
    }}
  });
  const {orderId,sessionId}=await paidOrder(h);
  const event={...completed('evt_live_ack',sessionId),livemode:true};
  await worker.fetch(await signed(event),h.env);
  assert.equal((await h.book.state.storage.get('private-receipt:'+orderId)).delivered,false);
  await worker.fetch(await signed(event),h.env);
  assert.equal((await h.book.state.storage.get('private-receipt:'+orderId)).delivered,true);
  assert.equal(attempts,2);assert.deepEqual(received[0],received[1]);
});

test('live checkout refuses missing or unhealthy private receipt storage before Stripe',async()=>{
  for(const env of [{JBH_PRIVATE_LIVE_RECEIPTS_ENABLED:'false'},{JBH_PRIVATE_WORKER:null},{JBH_PRIVATE_LIVE_RECEIPT_SECRET:'short'},{__privateReadinessResponse:()=>Response.json({configured:true})},{__privateReadinessResponse:()=>new Response('{}',{status:503})}]){
    const sku='BRAZ-SEW-BW-10-12-14';
    const h=liveEnv({...env,JBH_CATALOG:JSON.stringify({[sku]:CATALOG[sku]})});
    const health=await worker.fetch(get('/jbh/health',sf),h.env);
    assert.equal(health.status,503);
    assert.match((await health.json()).error,/private_receipt/);
    const checkout=await worker.fetch(post('/jbh/checkout',{items:[{sku,quantity:1}]},{...sf,'x-jbh-checkout-mode':h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox'}),h.env);
    assert.equal(checkout.status,503);
    assert.match((await checkout.json()).error,/private_receipt/);
    assert.equal(h.calls.length,0);
  }
});

test('private receiver retry alarm recovers a transient failure without a new Stripe event',async()=>{
  let sends=0;let alarm=null;
  const h=liveEnv({JBH_PRIVATE_WORKER:{fetch:async req=>{
    const p=await req.json();sends++;
    if(sends===1)return new Response('{}',{status:503});
    return Response.json({schema:'jbh-private/jusspay-live-receipt@v1',received:true,livemode:true,orderId:p.orderId,eventId:p.eventId,state:'awaiting_owner_review',duplicate:false});
  }}});
  const storage=h.book.state.storage;
  storage.getAlarm=async()=>alarm;storage.setAlarm=async t=>{alarm=t;};storage.deleteAlarm=async()=>{alarm=null;};
  const {orderId,sessionId}=await paidOrder(h);
  const event={...completed('evt_private_alarm',sessionId),livemode:true};
  assert.equal((await worker.fetch(await signed(event),h.env)).status,200);
  assert.equal((await storage.get('private-receipt:'+orderId)).delivered,false);
  assert.equal(typeof alarm,'number');
  await h.book.alarm();
  assert.equal(sends,2);
  assert.equal((await storage.get('private-receipt:'+orderId)).delivered,true);
  assert.equal(await storage.get('private-pending:'+orderId),undefined);
});

test('owner cannot mark a live order dispatched without private receipt acceptance',async()=>{
  const h=liveEnv({JBH_PRIVATE_WORKER:{fetch:async()=>Response.json({received:true})}});
  const {orderId,sessionId}=await paidOrder(h);
  await worker.fetch(await signed({...completed('evt_private_dispatch_gate',sessionId),livemode:true}),h.env);
  const r=await worker.fetch(post('/jbh/fulfillment/'+orderId+'/dispatched',{}, {'x-jbh-owner-key':OWNER_KEY}),h.env);
  assert.equal(r.status,409);assert.equal((await r.json()).error,'private_receipt_unconfirmed');
  assert.equal((await queue(h))[0].status,'awaiting_owner_dispatch');
});

test('checkout requires explicit matching payment mode before provider or order-book activity',async()=>{
  for(const h of [jbhEnv(),liveEnv({JBH_CATALOG:JSON.stringify({'BRAZ-SEW-BW-10-12-14':CATALOG['BRAZ-SEW-BW-10-12-14']})})]){
    const expected=h.env.JBH_STRIPE_LIVE==='true'?'live':'sandbox';
    for(const mode of [undefined,'invalid',expected==='live'?'sandbox':'live']){
      const headers={...sf,...(mode?{'x-jbh-checkout-mode':mode}:{})};
      const response=await worker.fetch(post('/jbh/checkout',{items:[{sku:'BRAZ-SEW-BW-10-12-14',quantity:1}]},headers),h.env);
      assert.equal(response.status,409);
      assert.equal((await response.json()).error,'jbh_checkout_mode_mismatch');
      assert.equal(h.calls.length,0);
      assert.equal((await h.book.state.storage.list({prefix:'order:'})).size,0);
    }
  }
});
test('order book independently rejects stale checkout mode before storage or provider access',async()=>{
  const h=jbhEnv();
  for(const mode of ['live',undefined]){
    const response=await h.book.fetch(new Request('https://internal/checkout',{method:'POST',body:JSON.stringify({requestId:crypto.randomUUID(),expectedMode:mode,priced:{}})}));
    assert.equal(response.status,409);
    assert.equal((await response.json()).error,'jbh_checkout_mode_mismatch');
  }
  assert.equal(h.calls.length,0);
  assert.equal((await h.book.state.storage.list({prefix:'order:'})).size,0);
});


test('owner-only catalog export returns exact configured SKUs without exposing credentials or extra fields',async()=>{
  const h=jbhEnv({JBH_CATALOG:JSON.stringify({...CATALOG,'OTHER-01':{approved:true,name:'Other',unitAmount:1000,currency:'usd',vendor:'manual-procurement',privateNote:'never-export'}})});
  for(const headers of [{},sf,{'x-jbh-owner-key':'wrong'}]){
    const denied=await worker.fetch(get('/jbh/catalog-export',headers),h.env);
    assert.equal(denied.status,401);
  }
  const response=await worker.fetch(get('/jbh/catalog-export',{'x-jbh-owner-key':OWNER_KEY}),h.env);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const exported=await response.json();
  assert.equal(exported.schema,'jusspay/jbh-catalog-export@v1');
  assert.equal(exported.livemode,false);
  assert.equal(Object.keys(exported.catalog).length,4);
  assert.deepEqual(exported.catalog['JBH-BS-14'],CATALOG['JBH-BS-14']);
  assert.equal(Object.hasOwn(exported.catalog['OTHER-01'],'privateNote'),false);
  assert.equal(exported.supplierProviderVerified,false);
  assert.equal(h.calls.length,0);
});

function persistentFixture(overrides={}){
  const sku='JBH-BS-14',priceId='price_jbhfixture',productId='prod_jbhfixture';
  const item=CATALOG[sku];
  const h=jbhEnv({JBH_CATALOG:JSON.stringify({[sku]:item}),
    JBH_PERSISTENT_PRICES_ENABLED:'true',
    JBH_STRIPE_PRICE_MAP:JSON.stringify({[sku]:{priceId,productId}})});
  const original=h.env.STRIPE_FETCH;
  const price={id:priceId,active:true,livemode:false,type:'one_time',billing_scheme:'per_unit',
    currency:'usd',unit_amount:item.unitAmount,product:productId,lookup_key:sku,metadata:{jbh_sku:sku},...overrides};
  h.env.__priceFixtures={[priceId]:price};
  h.env.STRIPE_FETCH=async(url,init={})=>{
    if(String(url).endsWith('/prices/'+priceId)){
      h.calls.push({path:'prices/'+priceId,method:init.method||'GET'});
      return Response.json(price);
    }
    return original(url,init);
  };
  return {h,sku,priceId,productId};
}
test('persistent pricing sends only the verified Price ID and never client amounts or inline price data',async()=>{
  const {h,sku,priceId}=persistentFixture();
  const response=await worker.fetch(post('/jbh/checkout',{items:[{sku,quantity:1,unitAmount:1,priceId:'price_client'}]},{...sf,'x-jbh-checkout-mode':'sandbox'}),h.env);
  assert.equal(response.status,200);
  const chargeCapable=h.calls.find(c=>c.path==='checkout/sessions');
  assert.equal(chargeCapable.body['line_items[0][price]'],priceId);
  assert.equal([...h.sessions.values()][0].amount_subtotal,CATALOG[sku].unitAmount);
  assert.equal(Object.keys(chargeCapable.body).some(k=>k.startsWith('line_items[0][price_data]')),false);
  assert.ok(h.calls.findIndex(c=>c.path==='prices/'+priceId)<h.calls.findIndex(c=>c.path==='checkout/sessions'));
});
test('persistent pricing refuses mismatched Stripe SKU, amount, mode, or product without opening a session',async()=>{
  for(const overrides of [{unit_amount:1},{livemode:true},{metadata:{jbh_sku:'OTHER-01'}},{product:'prod_other'},{active:false},{lookup_key:'OTHER-01'}]){
    const {h,sku}=persistentFixture(overrides);
    const response=await worker.fetch(post('/jbh/checkout',{items:[{sku,quantity:1}]},{...sf,'x-jbh-checkout-mode':'sandbox'}),h.env);
    assert.equal(response.status,503);
    assert.equal(h.calls.some(c=>c.path==='checkout/sessions'),false);
  }
});
test('persistent mode requires a complete unique server-side Price ID mapping',()=>{
  const {h,sku,priceId,productId}=persistentFixture();
  h.env.JBH_STRIPE_PRICE_MAP='{}';
  assert.throws(()=>priceOrder(h.env,{items:[{sku,quantity:1}]}),{message:'jbh_stripe_price_map_invalid'});
  h.env.JBH_CATALOG=JSON.stringify({...CATALOG});
  h.env.JBH_STRIPE_PRICE_MAP=JSON.stringify(Object.fromEntries(Object.keys(CATALOG).map(key=>[key,{priceId,productId}])));
  assert.throws(()=>priceOrder(h.env,{items:[{sku,quantity:1}]}),{message:'jbh_stripe_price_map_invalid'});
});
test('a changed Price ID cannot reuse the original request idempotency key',async()=>{
  const {h,sku,productId}=persistentFixture();
  const body={requestId:crypto.randomUUID(),items:[{sku,quantity:1}]};
  const headers={...sf,'x-jbh-checkout-mode':'sandbox'};
  assert.equal((await worker.fetch(post('/jbh/checkout',body,headers),h.env)).status,200);
  h.env.JBH_STRIPE_PRICE_MAP=JSON.stringify({[sku]:{priceId:'price_changed',productId}});
  assert.equal((await worker.fetch(post('/jbh/checkout',body,headers),h.env)).status,409);
  assert.equal(h.calls.filter(c=>c.path==='checkout/sessions').length,1);
});

test('emergency stop blocks fresh storefront and internal checkout before provider or storage',async()=>{
  const h=liveEnv({JBH_LIVE_EMERGENCY_STATE:'halt-v1'});
  const requestId=crypto.randomUUID();
  const storefront=await worker.fetch(post('/jbh/checkout',{requestId,items:[{sku:'BRAZ-SEW-BW-10-12-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':'live'}),h.env);
  const internal=await h.book.fetch(new Request('https://internal/checkout',{method:'POST',body:JSON.stringify({requestId,expectedMode:'live',priced:{}})}));
  for(const response of [storefront,internal]){
    assert.equal(response.status,503);
    assert.equal((await response.json()).error,'jbh_live_not_approved');
  }
  assert.equal(h.calls.length,0);
  assert.equal((await h.book.state.storage.list({prefix:''})).size,0);
});


test('historical receipt-only readiness cannot confer checkout authority',async()=>{
  const h=liveEnv({JBH_CATALOG:JSON.stringify({'BRAZ-SEW-BW-10-12-14':CATALOG['BRAZ-SEW-BW-10-12-14']}),__privateReadinessResponse:()=>Response.json({schema:'jbh-private/jusspay-live-readiness@v1',livemode:true,configured:true,releaseSha:'a'.repeat(40)})});
  const requestId=crypto.randomUUID();
  const responses=[await worker.fetch(get('/jbh/health',sf),h.env),await worker.fetch(post('/jbh/checkout',{requestId,items:[{sku:'BRAZ-SEW-BW-10-12-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':'live'}),h.env),await h.book.fetch(new Request('https://internal/checkout',{method:'POST',body:JSON.stringify({requestId,expectedMode:'live',priced:{}})}))];
  for(const response of responses){assert.equal(response.status,503);assert.equal((await response.json()).error,'jbh_private_receipt_unavailable');}
  assert.equal(h.calls.length,0);
  assert.equal((await h.book.state.storage.list({prefix:''})).size,0);
});

test('emergency recovery is owner-only, explicitly halted, read-only until confirmed, and scoped to unpaid JBH sessions',async()=>{
  const h=liveEnv();
  const created=await worker.fetch(post('/jbh/checkout',{items:[{sku:'BRAZ-SEW-BW-10-12-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':'live'}),h.env);
  assert.equal(created.status,200);
  const {orderId}=await created.json(), path='/jbh/emergency/sessions/'+orderId, owner={'x-jbh-owner-key':OWNER_KEY};
  h.env.JBH_OWNER_BRIDGE_KEY='bridge-'+ 'a'.repeat(40);
  assert.equal((await worker.fetch(get(path,owner),h.env)).status,409);
  h.env.JBH_LIVE_EMERGENCY_STATE='halt-v1';
  assert.equal((await worker.fetch(get(path,sf),h.env)).status,401);
  assert.equal((await worker.fetch(get(path,{'x-jbh-owner-key':h.env.JBH_OWNER_BRIDGE_KEY}),h.env)).status,401);
  const inspect=await worker.fetch(get(path,owner),h.env);
  assert.equal(inspect.status,200);
  const report=await inspect.json();assert.equal(report.readOnly,true);assert.equal(report.eligible,true);
  assert.ok(!JSON.stringify(report).includes('checkout.stripe.com'));
  assert.equal((await worker.fetch(post(path,{confirmOrderId:'wrong'},owner),h.env)).status,400);
  assert.equal(h.calls.filter(x=>x.path.endsWith('/expire')).length,0);
  const done=await worker.fetch(post(path,{confirmOrderId:orderId},owner),h.env);
  assert.equal(done.status,200);assert.equal((await done.json()).expired,true);
  assert.equal(h.calls.filter(x=>x.path.endsWith('/expire')).length,1);
  assert.equal(await orderStatus(h,orderId),'pending');
  assert.equal((await worker.fetch(post(path,{confirmOrderId:orderId},owner),h.env)).status,409);
  assert.equal(h.calls.filter(x=>x.path.endsWith('/expire')).length,1);
  const sid=[...h.sessions.keys()][0];
  const event={...completed('evt_emergency_expired',sid),type:'checkout.session.expired',livemode:true};
  assert.equal((await worker.fetch(await signed(event),h.env)).status,200);
  assert.equal(await orderStatus(h,orderId),'expired');
});
test('emergency recovery preserves completed sessions and denies mismatched provider evidence',async()=>{
  const h=liveEnv(),{orderId,sessionId}=await paidOrder(h);
  h.env.JBH_LIVE_EMERGENCY_STATE='halt-v1';
  const path='/jbh/emergency/sessions/'+orderId,owner={'x-jbh-owner-key':OWNER_KEY};
  assert.equal((await worker.fetch(post(path,{confirmOrderId:orderId},owner),h.env)).status,409);
  h.sessions.get(sessionId).metadata.jbh_order_id='wrong';
  assert.equal((await worker.fetch(post(path,{confirmOrderId:orderId},owner),h.env)).status,409);
  assert.equal(h.calls.filter(x=>x.path.endsWith('/expire')).length,0);
});

test('live checkout rejects stale, mismatched and historical authority responses before Stripe',async()=>{
  const valid=probe=>({schema:probe.schema,livemode:true,configured:true,checkoutAuthority:'approved-v3',coreReleaseSha:probe.coreReleaseSha,nonce:probe.nonce,releaseSha:'a'.repeat(40)});
  for(const override of [
    {RELEASE_SHA:undefined},{RELEASE_SHA:'bad'},
    {__privateReadinessResponse:probe=>Response.json({...valid(probe),nonce:'stale'})},
    {__privateReadinessResponse:probe=>Response.json({...valid(probe),coreReleaseSha:'c'.repeat(40)})},
    {__privateReadinessResponse:probe=>Response.json({...valid(probe),releaseSha:'bad'})},
    {__privateReadinessResponse:probe=>Response.json({...valid(probe),schema:'jbh-private/jusspay-live-readiness@v1',checkoutAuthority:'approved-v1'})},
    {__privateReadinessResponse:()=>new Response('{}',{status:503})},
    {__privateReadinessResponse:probe=>Response.json(valid(probe))},
    {__privateReadinessResponse:probe=>Response.json(valid(probe),{headers:{'x-jbh-response-signature':'0'.repeat(64)}})},
    {__privateReadinessResponse:probe=>signedReadinessFixture(probe,'wrong-key-'.repeat(4))},
    {__privateReadinessResponse:()=>{throw new Error('receiver offline');}},
    {__privateReadinessResponse:probe=>Response.json({...valid(probe),schema:'jbh-private/jusspay-live-readiness@v2',checkoutAuthority:'approved-v2'})}
  ]){
    const h=liveEnv({JBH_CATALOG:JSON.stringify({'BRAZ-SEW-BW-10-12-14':CATALOG['BRAZ-SEW-BW-10-12-14']}),...override});
    const r=await worker.fetch(post('/jbh/checkout',{items:[{sku:'BRAZ-SEW-BW-10-12-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':'live'}),h.env);
    assert.equal(r.status,503);assert.equal((await r.json()).error,'jbh_private_receipt_unavailable');assert.equal(h.calls.length,0);
  }
});
test('live authority is bound to a fresh nonce on every check',async()=>{
  const probes=[];
  const h=liveEnv({__privateReadinessResponse:probe=>{
    probes.push(probe);
    return signedReadinessFixture(probe);
  }});
  const r=await worker.fetch(post('/jbh/checkout',{items:[{sku:'BRAZ-SEW-BW-10-12-14',quantity:1}]},{...sf,'x-jbh-checkout-mode':'live'}),h.env);
  assert.equal(r.status,200);assert.ok(probes.length>=2);
  assert.equal(new Set(probes.map(p=>p.nonce)).size,probes.length);
  assert.ok(probes.every(p=>p.coreReleaseSha===h.env.RELEASE_SHA));
});

test('checkout health and owner preflight reject invalid tax setup before any provider call',async()=>{
 const sku='BRAZ-SEW-BW-10-12-14';
 const withTax=Object.fromEntries(Object.entries(CATALOG).filter(([id])=>id===sku).map(([id,p])=>[id,{...p,taxCode:'txcd_12345678'}]));
 for(const overrides of [
  {JBH_SHIPPING:JSON.stringify({standard:800,express:1500,freeStandardOver:7000})},
  {JBH_CATALOG:JSON.stringify({[sku]:{...withTax[sku],taxCode:null}})},
  {JBH_AUTOMATIC_TAX_ENABLED:'misconfigured'}
 ]){
  const h=liveEnv({JBH_AUTOMATIC_TAX_ENABLED:'true',JBH_CATALOG:JSON.stringify(withTax),
   JBH_SHIPPING:JSON.stringify({standard:800,express:1500,freeStandardOver:7000,taxCode:'txcd_12345678'}),...overrides});
  const health=await worker.fetch(get('/jbh/health',sf),h.env);
  assert.equal(health.status,503);
  assert.equal((await health.json()).error,'jbh_tax_configuration_invalid');
  const preflight=await worker.fetch(get('/jbh/preflight',{'x-jbh-owner-key':OWNER_KEY}),h.env);
  assert.equal(preflight.status,503);
  assert.ok((await preflight.json()).blockers.includes('checkout_pricing_or_tax_invalid'));
  assert.equal(h.calls.length,0);
 }
});

test('all JBH readiness endpoints reject malformed price maps and invalid tax configuration',async()=>{
  const sku='BRAZ-SEW-BW-10-12-14';
  const monitorKey='monitor_'+'m'.repeat(40);
  const owner={'x-jbh-owner-key':OWNER_KEY};
  const monitor={'x-jbh-monitor-key':monitorKey};
  const catalog={[sku]:{...CATALOG[sku],taxCode:'txcd_12345678'}};
  const priceMap={[sku]:{priceId:'price_fixture',productId:'prod_fixture'}};
  const base={JBH_MONITOR_KEY:monitorKey,JBH_CATALOG:JSON.stringify(catalog),
    JBH_SHIPPING:JSON.stringify({standard:800,express:1500,freeStandardOver:7000,taxCode:'txcd_12345678'}),
    JBH_AUTOMATIC_TAX_ENABLED:'true',JBH_PERSISTENT_PRICES_ENABLED:'true',JBH_STRIPE_PRICE_MAP:JSON.stringify(priceMap)};
  for(const [overrides,error] of [
    [{JBH_STRIPE_PRICE_MAP:'{'},'jbh_stripe_price_map_invalid'],
    [{JBH_STRIPE_PRICE_MAP:'{}'},'jbh_stripe_price_map_invalid'],
    [{JBH_STRIPE_PRICE_MAP:JSON.stringify({[sku]:{priceId:'invalid',productId:'prod_fixture'}})},'jbh_stripe_price_map_invalid'],
    [{JBH_PERSISTENT_PRICES_ENABLED:'invalid'},'jbh_stripe_price_map_invalid'],
    [{JBH_AUTOMATIC_TAX_ENABLED:'invalid'},'jbh_tax_configuration_invalid'],
    [{JBH_CATALOG:JSON.stringify({[sku]:{...catalog[sku],taxCode:null}})},'jbh_tax_configuration_invalid'],
    [{JBH_SHIPPING:JSON.stringify({standard:800,express:1500,freeStandardOver:7000})},'jbh_tax_configuration_invalid']
  ]){
    const h=liveEnv({...base,...overrides});
    const health=await worker.fetch(get('/jbh/health',sf),h.env);
    assert.equal(health.status,503);
    assert.equal((await health.json()).error,error);
    for(const [path,headers] of [['/jbh/preflight',owner],['/jbh/monitoring-preflight',monitor]]){
      const response=await worker.fetch(get(path,headers),h.env);
      assert.equal(response.status,503,path);
      const body=await response.json();
      assert.equal(body.configurationValid,false);
      assert.equal(body.providerVerified,false);
      assert.ok(body.blockers.includes('checkout_pricing_or_tax_invalid'),path);
    }
    const launch=await worker.fetch(get('/jbh/launch-readiness',owner),h.env);
    assert.equal(launch.status,200);
    const body=await launch.json();
    assert.equal(body.configurationComplete,false);
    assert.equal(body.checks.checkoutPricingConfigured,false);
    assert.equal(body.providerVerified,false);
    assert.equal(h.calls.length,0);
    assert.equal(h.sessions.size,0);
  }
  const valid=liveEnv(base);
  const launch=await worker.fetch(get('/jbh/launch-readiness',owner),valid.env);
  const body=await launch.json();
  assert.equal(body.checks.checkoutPricingConfigured,true);
  assert.equal(body.configurationComplete,true);
  assert.equal(body.providerVerified,false);
  const denied=await worker.fetch(get('/jbh/monitoring-preflight',owner),valid.env);
  assert.equal(denied.status,401);
  const response=await worker.fetch(get('/jbh/monitoring-preflight',monitor),valid.env);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const observed=await response.json();
  assert.equal(observed.providerVerified,false);
  assert.equal(observed.chargesCollected,false);
  assert.ok(!observed.blockers.includes('checkout_pricing_or_tax_invalid'));
  assert.equal(valid.calls.length,0);
  assert.equal(valid.sessions.size,0);
});

const bundlesSku='JBH-FIXTURE-BUNDLES';
const bundlesAuthority=()=>({
  enabled:true,mode:'verified-bundles-owner-handoff',skus:[bundlesSku],
  verifiedAt:Date.now(),evidenceRef:'fixture:bundles:inventory',
  shippingEvidenceRef:'fixture:bundles:shipping',
  ownerHandoffVerified:true,ownerReceiptRef:'fixture:bundles:handoff'
});
const bundlesFixture=entry=>liveEnv({
  JBH_CATALOG:JSON.stringify({[bundlesSku]:{approved:true,name:'Synthetic Hair Bundle',unitAmount:7500,currency:'usd',vendor:'dropship-bundles'}}),
  JBH_VENDOR_SALES_AUTHORITY:JSON.stringify({'dropship-bundles':entry})
});
test('verified Dropship Bundles routes a signed paid order to one distinct owner handoff',async()=>{
  const h=bundlesFixture(bundlesAuthority());
  const readiness=await worker.fetch(get('/jbh/health',sf),h.env);
  assert.equal(readiness.status,200);
  const {orderId,sessionId}=await paidOrder(h,[{sku:bundlesSku,quantity:1}]);
  const event={...completed('evt_bundles_paid',sessionId),livemode:true};
  assert.deepEqual(await (await worker.fetch(await signed(event),h.env)).json(),{received:true});
  assert.deepEqual(await (await worker.fetch(await signed(event),h.env)).json(),{received:true,duplicate:true});
  const orders=await queue(h);
  assert.equal(orders.length,1);
  assert.equal(orders[0].orderId,orderId);
  assert.deepEqual(Object.keys(orders[0].vendors),['dropship-bundles']);
  assert.equal(orders[0].vendorPlans[0].handoff,'shopify-hair-fulfillment-owner');
  assert.equal(orders[0].vendorPlans[0].autoDispatch,false);
});

test('Dropship Bundles fails before contacting Stripe if shipping, timing, SKU or handoff proof does not match',async()=>{
 for(const override of [
  {shippingEvidenceRef:undefined},{shippingEvidenceRef:'fixture:bundles:inventory'},
  {verifiedAt:Date.now()-8*86400000},
  {skus:['JBH-FIXTURE-OTHER']},
  {mode:'verified-owner-handoff'},
  {ownerReceiptRef:undefined}
 ]){
  const h=bundlesFixture({...bundlesAuthority(),...override});
  const r=await worker.fetch(post('/jbh/checkout',{items:[{sku:bundlesSku,quantity:1}]},{...sf,'x-jbh-checkout-mode':'live'}),h.env);
  assert.equal(r.status,503);
  assert.equal(h.calls.length,0);
  assert.match((await r.json()).error,/^jbh_vendor_(shipping_not_verified|not_verified|handoff_not_verified)$/);
 }
});
