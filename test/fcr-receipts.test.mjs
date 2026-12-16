import test from 'node:test';
import assert from 'node:assert/strict';
import {createFcrCommerceReceipt,fcrReceiptConfig,sendFcrCommerceReceipt,FCR_RECEIPT_URL} from '../src/fcr-receipts.mjs';

const sha='a'.repeat(40);
const key='k'.repeat(48);
const env={STRIPE_LIVE:'true',RELEASE_SHA:sha,FCR_RECEIPT_INGEST_KEY:key};

test('FCR receipt config is live-only, release-bound and server-secret-only',()=>{
  assert.equal(fcrReceiptConfig({...env,STRIPE_LIVE:'false'}),null);
  assert.deepEqual(fcrReceiptConfig({...env,STRIPE_LIVE:'false',JBH_STRIPE_LIVE:'true'}),{url:FCR_RECEIPT_URL,key,releaseSha:sha});
  assert.equal(fcrReceiptConfig({...env,FCR_RECEIPT_INGEST_KEY:''}),null);
  assert.equal(fcrReceiptConfig({...env,RELEASE_SHA:'short'}),null);
  assert.equal(fcrReceiptConfig({...env,FCR_RECEIPT_INGEST_URL:'https://attacker.example/collect'}),null);
  assert.deepEqual(fcrReceiptConfig(env),{url:FCR_RECEIPT_URL,key,releaseSha:sha});
});

test('receipt projection contains only hashed order identity and the FCR v1 allowlist',async()=>{
  const receipt=await createFcrCommerceReceipt({
    eventId:'evt_123',orderRef:'jbho_random-order-id',product:'jbh',
    event:'payment_recorded',grossMinor:1299,occurredAt:'2026-12-15T12:00:00.000Z',releaseSha:sha
  });
  assert.deepEqual(Object.keys(receipt).sort(),[
    'schema','receiptId','orderRefHash','product','mode','event','grossMinor','currency','occurredAt','releaseSha'
  ].sort());
  assert.match(receipt.receiptId,/^[a-f0-9]{64}$/);
  assert.match(receipt.orderRefHash,/^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(receipt).includes('jbho_random-order-id'),false);
  assert.equal(receipt.mode,'live');
  await assert.rejects(()=>createFcrCommerceReceipt({
    eventId:'evt_123',orderRef:'order',product:'unknown',event:'payment_recorded',
    grossMinor:100,occurredAt:'2026-12-15T12:00:00.000Z',releaseSha:sha
  }),/invalid_fcr_receipt_input/);
  await assert.rejects(()=>createFcrCommerceReceipt({
    eventId:'evt_123',orderRef:'order',product:'jbh',event:'refund_hold',
    grossMinor:100,occurredAt:'2026-12-15T12:00:00.000Z',releaseSha:sha
  }),/unexpected_fcr_receipt_amount/);
});

test('transport validates exact FCR acknowledgement and never sends when unconfigured',async()=>{
  let calls=0;
  const receipt=await createFcrCommerceReceipt({
    eventId:'evt_456',orderRef:'order-2',product:'fcr',event:'payment_recorded',
    grossMinor:100,occurredAt:'2026-12-15T12:00:00.000Z',releaseSha:sha
  });
  const off=await sendFcrCommerceReceipt({...env,FCR_RECEIPT_INGEST_KEY:undefined},receipt,async()=>{calls++;});
  assert.deepEqual(off,{state:'not_configured'});
  assert.equal(calls,0);
  const ok=await sendFcrCommerceReceipt(env,receipt,async(url,options)=>{
    calls++;assert.equal(url,FCR_RECEIPT_URL);assert.equal(options.redirect,'error');
    assert.equal(options.headers['x-jusspay-receipt-key'],key);
    return new Response(JSON.stringify({accepted:true,receiptId:receipt.receiptId,duplicate:false}),{status:201});
  });
  assert.deepEqual(ok,{state:'delivered',duplicate:false});
  const conflict=await sendFcrCommerceReceipt(env,receipt,async()=>{calls++;return new Response(JSON.stringify({accepted:false,error:'receipt_conflict'}),{status:409});});
  assert.deepEqual(conflict,{state:'retry'});
  assert.equal(calls,2);
});

test('pending receipts remain deliverable after a Worker release changes',async()=>{
  const originalReleaseSha='b'.repeat(40);
  const currentReleaseSha='c'.repeat(40);
  const pending=await createFcrCommerceReceipt({
    eventId:'evt_previous_release',orderRef:'order-previous-release',product:'jbh',
    event:'payment_recorded',grossMinor:2500,occurredAt:'2026-12-15T12:00:00.000Z',releaseSha:originalReleaseSha
  });
  const currentEnv={...env,RELEASE_SHA:currentReleaseSha};
  const result=await sendFcrCommerceReceipt(currentEnv,pending,async(url,options)=>{
    assert.equal(url,FCR_RECEIPT_URL);
    assert.equal(JSON.parse(options.body).releaseSha,originalReleaseSha);
    return new Response(JSON.stringify({accepted:true,receiptId:pending.receiptId,duplicate:false}),{status:201});
  });
  assert.deepEqual(result,{state:'delivered',duplicate:false});
});
