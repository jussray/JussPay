import test from 'node:test';
import assert from 'node:assert/strict';
import {JbhOrderBook,priceOrder,reconcileSession} from '../src/jbh-orders.mjs';
import {memoryStorage} from './harness.mjs';

const sku='TEST-HAIR';
const catalog={[sku]:{approved:true,name:'Test product',unitAmount:1000,currency:'usd',vendor:'manual-procurement',taxCode:'txcd_99999999'}};
const shipping={standard:100,express:200,freeStandardOver:null,taxCode:'txcd_92010001'};
const input={items:[{sku,quantity:1}]};
function fixture(overrides={}){
  const calls=[];
  const env={JBH_AUTOMATIC_TAX_ENABLED:'true',JBH_STRIPE_LIVE:'false',JBH_TEST_ACCOUNT_ID:'acct_testFixture',
    JBH_STRIPE_SECRET_KEY:'sk_test_fixture',JBH_STRIPE_API_VERSION:'fixture',JBH_STOREFRONT_ORIGIN:'https://merchant.example',
    JBH_CATALOG:JSON.stringify(catalog),JBH_SHIPPING:JSON.stringify(shipping),
    JBH_JUSSPAY_RECEIPTS_ENABLED:'true',JBH_JUSSPAY_RECEIPT_SECRET:'r'.repeat(40),
    JBH_PRIVATE_WORKER:{fetch:async()=>new Response('{}',{status:200})},...overrides};
  env.STRIPE_FETCH=async(url,options)=>{
    const path=new URL(url).pathname;
    calls.push({path,body:options.body});
    if(path==='/v1/account')return Response.json({id:env.JBH_TEST_ACCOUNT_ID,charges_enabled:true,details_submitted:true});
    if(path==='/v1/checkout/sessions')return Response.json({id:'cs_test_fixture',livemode:false,url:'https://checkout.stripe.com/c/fixture',automatic_tax:{enabled:env.__taxEnabled!==false,status:'requires_location_inputs'}});
    throw Error('unexpected provider call');
  };
  const book=new JbhOrderBook({storage:memoryStorage()},env);
  const checkout=async(id='fixture-request')=>book.fetch(new Request('https://internal/checkout',{method:'POST',body:JSON.stringify({requestId:id,priced:priceOrder(env,input),expectedMode:'sandbox'})}));
  return {env,book,calls,checkout};
}

test('opt-in order checkout sends automatic tax with inclusive merchandise and shipping',async()=>{
  const h=fixture();
  assert.equal((await h.checkout()).status,200);
  const body=h.calls.find(c=>c.path==='/v1/checkout/sessions').body;
  assert.equal(body.get('automatic_tax[enabled]'),'true');
  assert.equal(body.get('line_items[0][price_data][tax_behavior]'),'inclusive');
  assert.equal(body.get('line_items[0][price_data][product_data][tax_code]'),catalog[sku].taxCode);
  assert.equal(body.get('shipping_options[0][shipping_rate_data][tax_behavior]'),'inclusive');
  assert.equal(body.get('shipping_options[0][shipping_rate_data][tax_code]'),shipping.taxCode);
  h.env.JBH_AUTOMATIC_TAX_ENABLED='false';
  assert.equal((await h.checkout()).status,409);
});

test('missing classification fails closed; disabled migration retains legacy pricing',()=>{
  const h=fixture({JBH_CATALOG:JSON.stringify({[sku]:{...catalog[sku],taxCode:undefined}})});
  assert.throws(()=>priceOrder(h.env,input),/jbh_tax_configuration_invalid/);
  h.env.JBH_AUTOMATIC_TAX_ENABLED='false';
  assert.equal(priceOrder(h.env,input).total,1100);
});

test('tax-disabled provider response never exposes checkout URL',async()=>{
  const h=fixture({__taxEnabled:false});
  const r=await h.checkout();
  assert.equal(r.status,502);
  assert.equal((await r.json()).error,'jbh_tax_configuration_mismatch');
});

test('paid automatic-tax order requires complete provider assessment and unchanged total',()=>{
  const h=fixture();
  const order={...priceOrder(h.env,input),id:'order_fixture',sessionId:'cs_test_fixture'};
  const s={id:order.sessionId,client_reference_id:order.id,metadata:{jbh_order_id:order.id},mode:'payment',livemode:false,currency:'usd',
    amount_subtotal:1000,amount_total:1100,total_details:{amount_shipping:100,amount_tax:60},payment_status:'paid',automatic_tax:{enabled:true,status:'complete'}};
  assert.equal(reconcileSession(s,order),true);
  for(const patch of [{automatic_tax:{enabled:false,status:'complete'}},{automatic_tax:{enabled:true,status:'requires_location_inputs'}},{amount_total:1160}]){
    assert.equal(reconcileSession({...s,...patch},order),false);
  }
});
