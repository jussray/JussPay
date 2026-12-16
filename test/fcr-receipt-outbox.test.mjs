import test from 'node:test';
import assert from 'node:assert/strict';
import {enqueueFcrReceipt,armFcrReceiptQueue,flushFcrReceiptQueue} from '../src/fcr-receipt-outbox.mjs';
import {createFcrCommerceReceipt} from '../src/fcr-receipts.mjs';

class Storage{
  constructor(){this.data=new Map();this.alarm=null;}
  async get(k){return this.data.get(k);}
  async put(k,v){this.data.set(k,structuredClone(v));}
  async delete(k){this.data.delete(k);}
  async list({prefix='',limit=100}={}){return new Map([...this.data.entries()].filter(([k])=>k.startsWith(prefix)).slice(0,limit));}
  async getAlarm(){return this.alarm;}
  async setAlarm(v){this.alarm=v;}
  async deleteAlarm(){this.alarm=null;}
  async transaction(fn){return fn(this);}
}
const sha='b'.repeat(40),key='s'.repeat(48);
const env={STRIPE_LIVE:'true',RELEASE_SHA:sha,FCR_RECEIPT_INGEST_KEY:key};
const receipt=()=>createFcrCommerceReceipt({eventId:'evt_outbox',orderRef:'order-123',product:'jbh',event:'payment_recorded',grossMinor:100,occurredAt:'2026-12-15T12:00:00.000Z',releaseSha:sha});

test('outbox preserves pending receipt while credentials are absent and drains after provisioning',async()=>{
  const storage=new Storage(),item=await receipt();
  assert.equal((await enqueueFcrReceipt(storage,item,{STRIPE_LIVE:'true',RELEASE_SHA:sha})).state,'queued');
  assert.ok(storage.alarm,'pending receipts must arm a retry even before credentials are provisioned');
  assert.deepEqual(await flushFcrReceiptQueue(storage,{STRIPE_LIVE:'true',RELEASE_SHA:sha}),{state:'not_configured',pending:1});
  assert.equal((await storage.list({prefix:'fcr-receipt:'})).size,1);
  assert.ok(storage.alarm>Date.now(),'unconfigured receipts must retain a bounded retry alarm');
  const result=await flushFcrReceiptQueue(storage,env,async()=>new Response(JSON.stringify({accepted:true,receiptId:item.receiptId,duplicate:false}),{status:201}));
  assert.deepEqual(result,{state:'processed',pending:0});
  assert.equal(await storage.get('fcr-receipt:'+item.receiptId),undefined);
  const delivered=await storage.get('fcr-delivered:'+item.receiptId);
  assert.equal(typeof delivered.deliveredAt,'number');
  assert.equal(await enqueueFcrReceipt(storage,item,env).then(x=>x.state),'duplicate');
  assert.equal(storage.alarm,null);
});

test('outbox retains transient failures for bounded retry without failing the source event',async()=>{
  const storage=new Storage(),item=await receipt();
  await enqueueFcrReceipt(storage,item,env);
  const result=await flushFcrReceiptQueue(storage,env,async()=>new Response('unavailable',{status:503}));
  assert.equal(result.state,'processed');
  const stored=await storage.get('fcr-receipt:'+item.receiptId);
  assert.equal(stored.delivered,false);
  assert.equal(stored.attempts,1);
  assert.ok(stored.nextAttemptAt>Date.now());
  assert.ok(storage.alarm);
});
