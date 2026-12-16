import {fcrReceiptConfig,sendFcrCommerceReceipt} from './fcr-receipts.mjs';

const prefix='fcr-receipt:';

export async function enqueueFcrReceipt(storage,receipt,env) {
  if(!storage||!receipt)throw new TypeError('fcr_receipt_storage_required');
  const key=prefix+receipt.receiptId;
  const existing=await storage.get(key);
  if(existing?.delivered===true||await storage.get('fcr-delivered:'+receipt.receiptId))return {state:'duplicate'};
  if(!existing)await storage.put(key,{receipt,attempts:0,nextAttemptAt:0,delivered:false});
  const armed=await armFcrReceiptQueue(storage,env);
  return {state:existing?'pending':'queued',armed};
}

export async function armFcrReceiptQueue(storage,_env) {
  const pending=await storage.list({prefix,limit:1});
  if(pending.size===0)return false;
  const alarm=await storage.getAlarm();
  if(alarm===null||alarm>Date.now()+1000)await storage.setAlarm(Date.now()+1000);
  return true;
}

export async function flushFcrReceiptQueue(storage,env,fetchImpl=fetch) {
  if(!fcrReceiptConfig(env)){
    const pending=(await storage.list({prefix,limit:100})).size;
    if(pending===0)await storage.deleteAlarm();
    else await storage.setAlarm(Date.now()+60*60*1000);
    return {state:'not_configured',pending};
  }
  const now=Date.now();
  const rows=await storage.list({prefix,limit:20});
  for(const [key,job] of rows){
    if(job.delivered===true||job.nextAttemptAt>now)continue;
    if(job.attempts>=12){
      await storage.transaction(async tx=>{
        await tx.put('fcr-reconciliation:'+job.receipt.receiptId,{reason:'receipt_delivery_retry_exhausted',attempts:job.attempts,at:now});
        await tx.delete(key);
      });
      continue;
    }
    const next={...job,attempts:job.attempts+1,nextAttemptAt:now+Math.min(3600000,60000*2**Math.min(job.attempts,6))};
    await storage.put(key,next);
    const result=await sendFcrCommerceReceipt(env,job.receipt,fetchImpl);
    if(result.state==='delivered'){
      await storage.put('fcr-delivered:'+job.receipt.receiptId,{deliveredAt:Date.now(),duplicate:result.duplicate});
      await storage.delete(key);
    }
  }
  const remaining=await storage.list({prefix,limit:100});
  if(remaining.size===0)await storage.deleteAlarm();
  else await storage.setAlarm(Date.now()+60000);
  return {state:'processed',pending:remaining.size};
}
