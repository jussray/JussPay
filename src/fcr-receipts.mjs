const PRODUCTS = new Set(['jbh','truthweaver','chief','sol','promptos','fcr','thinktank']);
const EVENTS = new Set(['payment_recorded','refund_hold','dispute_hold','confirmation_accepted','fulfillment_dispatched']);
export const FCR_RECEIPT_URL = 'https://api.foundercontrolroom.org/ingest/jusspay-receipts';
const SHA = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;

async function hash(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2,'0')).join('');
}

export function fcrReceiptConfig(env) {
  if (!env || (env.STRIPE_LIVE !== 'true' && env.JBH_STRIPE_LIVE !== 'true') || !SHA.test(env.RELEASE_SHA || '') ||
      typeof env.FCR_RECEIPT_INGEST_KEY !== 'string' ||
      env.FCR_RECEIPT_INGEST_KEY.length < 32 || env.FCR_RECEIPT_INGEST_KEY.length > 512) return null;
  if (env.FCR_RECEIPT_INGEST_URL && env.FCR_RECEIPT_INGEST_URL !== FCR_RECEIPT_URL) return null;
  return { url:FCR_RECEIPT_URL, key:env.FCR_RECEIPT_INGEST_KEY, releaseSha:env.RELEASE_SHA };
}

export async function createFcrCommerceReceipt({
  eventId, orderRef, product, event, grossMinor=null, occurredAt, releaseSha
}={}) {
  if (typeof eventId !== 'string' || !eventId || eventId.length > 200 ||
      typeof orderRef !== 'string' || !orderRef || orderRef.length > 200 ||
      !PRODUCTS.has(product) || !EVENTS.has(event) ||
      !SHA.test(releaseSha || '') || typeof occurredAt !== 'string' ||
      !Number.isFinite(Date.parse(occurredAt)) || new Date(occurredAt).toISOString() !== occurredAt) {
    throw new TypeError('invalid_fcr_receipt_input');
  }
  if (event === 'payment_recorded') {
    if (!Number.isSafeInteger(grossMinor) || grossMinor < 1 || grossMinor > 100000000) throw new TypeError('invalid_fcr_receipt_amount');
  } else if (grossMinor !== null) throw new TypeError('unexpected_fcr_receipt_amount');

  const receiptId = await hash('jusspay:fcr-receipt:v1:' + eventId + ':' + product + ':' + event);
  const orderRefHash = await hash('jusspay:fcr-order:v1:' + orderRef);
  return Object.freeze({
    schema:'jusspay/commerce-receipt@v1', receiptId, orderRefHash, product,
    mode:'live', event, grossMinor, currency:'usd', occurredAt, releaseSha
  });
}

export async function sendFcrCommerceReceipt(env, receipt, fetchImpl=fetch) {
  const config = fcrReceiptConfig(env);
  if (!config) return {state:'not_configured'};
  if (!receipt || receipt.schema !== 'jusspay/commerce-receipt@v1' ||
      receipt.mode !== 'live' || receipt.releaseSha !== config.releaseSha ||
      !SHA256.test(receipt.receiptId || '') || !SHA256.test(receipt.orderRefHash || '')) {
    return {state:'invalid_receipt'};
  }
  try {
    const response = await fetchImpl(config.url, {
      method:'POST', redirect:'error', cache:'no-store', signal:AbortSignal.timeout(5000),
      headers:{
        'content-type':'application/json', accept:'application/json',
        'x-jusspay-receipt-key':config.key
      },
      body:JSON.stringify(receipt)
    });
    if (response.status !== 200 && response.status !== 201) return {state:'retry'};
    const raw = await response.text();
    if (raw.length > 2048) return {state:'retry'};
    let ack; try { ack=JSON.parse(raw); } catch { return {state:'retry'}; }
    if (ack?.accepted !== true || ack.receiptId !== receipt.receiptId || typeof ack.duplicate !== 'boolean') return {state:'retry'};
    return {state:'delivered',duplicate:ack.duplicate};
  } catch { return {state:'retry'}; }
}
