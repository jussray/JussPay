import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const worker=readFileSync(new URL('../src/worker.mjs',import.meta.url),'utf8');
const jbh=readFileSync(new URL('../src/jbh-orders.mjs',import.meta.url),'utf8');

test('subscription webhook projects only provider-verified paid invoices and refund/dispute holds',()=>{
  assert.match(worker,/event\.type==='invoice\.paid'&&o\.status==='paid'/);
  assert.match(worker,/receiptEvent='payment_recorded'/);
  assert.match(worker,/event\.type==='charge\.dispute\.created'\?'dispute_hold':'refund_hold'/);
  assert.match(worker,/enqueueFcrReceipt\(this\.state\.storage,priorEvent\.fcrReceipt,this\.env\)/);
  assert.match(worker,/flushFcrReceiptQueue\(this\.state\.storage,this\.env\)/);
});

test('JBH projects only reconciled paid/refund/dispute/owner-dispatch transitions',()=>{
  assert.match(jbh,/next\?\.status==='paid'\?'payment_recorded'/);
  assert.match(jbh,/next\?\.status==='disputed'\?'dispute_hold'/);
  assert.match(jbh,/event:'fulfillment_dispatched'/);
  assert.match(jbh,/await enqueueFcrReceipt\(storage,fcrReceipt,this\.env\)/);
  assert.match(jbh,/flushFcrReceiptQueue\(storage,this\.env\)/);
  assert.match(jbh,/if\(pendingPrivate\|\|pendingConfirmation\|\|pendingFcr\)await storage\.setAlarm/);
});
