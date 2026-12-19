const SCALE = 1000000n;
const format = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const currency = cents => format.format(Number(cents)/100);
function parse(text,dp,pattern) {
  if(typeof text!=='string'||!pattern.test(text.trim()))return null;
  const [whole,part='']=text.trim().replaceAll(',','').split('.');
  return BigInt(whole)*10n**BigInt(dp)+BigInt(part.padEnd(dp,'0'));
}
const amount = text => parse(text,2,/^(?:(?:0|[1-9][0-9]{0,8})|(?:[1-9][0-9]{0,2}(?:,[0-9]{3}){1,2}))(?:\.[0-9]{1,2})?$/);
const percentage = text => parse(text,4,/^(?:0|[1-9][0-9]{0,2})(?:\.[0-9]{1,4})?$/);
const goodDate = v => typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const review = reason=>({state:'needs_review',reason});
export function reconcile(input) {
  if(!input||input.confirmed!==true||input.scope!=='single_full_settlement')return review('Confirm one full settlement; installments are not supported.');
  if(input.currency!=='USD'||input.receivedCurrency!=='USD')return review('Demo supports matching USD only; no currency conversions.');
  const [gross,flat,advance,received]=['gross','flat','advance','received'].map(k=>amount(input[k]));
  const [split,pre,post,advanceRate]=['split','pre','post','advanceRate'].map(k=>percentage(input[k]));
  if([gross,flat,advance].some(v=>v===null)||[split,pre,post,advanceRate].some(v=>v===null||v>SCALE))return review('Enter each money amount and percentage explicitly.');
  if(typeof input.noDeductions!=='boolean'||(input.noDeductions&&(pre||post||flat||advance)))return review('The no-deductions setting conflicts with the supplied terms.');
  const denom=SCALE**3n;
  const numer=gross*(SCALE-pre)*split*(SCALE-post)-flat*denom;
  if(numer<0n)return review('Fees exceed the artist share.');
  const rounded=(numer+denom/2n)/denom;
  const recoupDenom=denom*SCALE;
  const rateLimit=(numer*advanceRate+recoupDenom/2n)/recoupDenom;
  const recouped=rateLimit<advance?rateLimit:advance;
  const expected=rounded-recouped;
  if(input.due||input.asOf){
    if(!goodDate(input.due)||!goodDate(input.asOf))return review('Enter both a confirmed due date and a valid date to check against.');
  }
  const timing=input.due?(input.asOf>input.due?'past_due_date':'on_or_before_due_date'):'not_assessed';
  if(typeof input.received!=='string')return review('Enter a valid received amount in USD, or leave it blank if unverified.');
  if(!input.received.trim())return {state:'payment_unverified',reason:'No payment amount supplied; that does not prove nothing was paid.',expected,recouped,timing};
  if(received===null)return review('Enter a valid received amount in USD.');
  const gap=expected-received;
  return {state:gap===0n?'match':'variance',expected,received,gap,recouped,timing};
}
if(typeof document!=='undefined'){
  const form=document.querySelector('form');
  const fields=form.elements;
  const out=document.querySelector('output');
  const ui=()=> {
    const input=Object.fromEntries(new FormData(form));
    const result=reconcile({...input,currency:'USD',receivedCurrency:'USD',scope:'single_full_settlement',confirmed:fields.confirmed.checked,noDeductions:fields.noDeductions.checked});
    const titles={needs_review:'Needs review',payment_unverified:'Payment unverified',match:'Amounts match',variance:'Difference to review'};
    const status=out.querySelector('[data-output=status]');
    status.textContent=titles[result.state];
    out.dataset.kind=result.state;
    out.querySelector('[data-output=expected]').textContent=result.expected===undefined?'Not calculated':currency(result.expected);
    out.querySelector('[data-output=variance]').textContent=result.gap===undefined?'Not calculated':currency(result.gap<0n?-result.gap:result.gap)+(result.gap===0n?'':result.gap>0n?' less received':' more received');
    const timing=result.timing==='past_due_date'?' The supplied due date has passed.':result.timing==='on_or_before_due_date'?' The supplied due date has not passed.':'';
    out.querySelector('[data-output=detail]').textContent=(result.reason??(result.state==='match'?'The amounts match the supplied terms.':'A difference does not explain why a payment differs.'))+timing;
  };
  form.addEventListener('submit',e=>{e.preventDefault();ui();});
  for(const btn of document.querySelectorAll('[data-preset]'))btn.addEventListener('click',()=>{form.reset();fields.received.value=btn.dataset.preset;ui();});
  ui();
}
