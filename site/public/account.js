const $=id=>document.getElementById(id);
let cfg,token,epoch=0,authBusy=false;
const status=msg=>{$('status').textContent=msg;};
async function call(name,{method='GET',body,authenticated=true}={}){
  const headers={accept:'application/json'};
  if(authenticated){if(!token)throw Error('Sign in first.');headers.authorization='Bearer '+token;}
  if(body!==undefined)headers['content-type']='application/json';
  const r=await fetch('/api/account/'+name,{method,headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'omit',redirect:'error',cache:'no-store'});
  if(!r.ok){if(r.status===401&&authenticated)clearSession();throw Error('Billing request unavailable ('+r.status+').');}
  return r.json();
}
function clearSession(){epoch++;token=undefined;$('private').hidden=true;$('auth').hidden=false;$('rights').replaceChildren();$('catalog').replaceChildren();}
function text(tag,value){const el=document.createElement(tag);el.textContent=value;return el;}
function money(amount,currency){try{return new Intl.NumberFormat(undefined,{style:'currency',currency:currency.toUpperCase()}).format(amount/100);}catch{return 'Price unavailable';}}
function redirectProvider(value,host){const u=new URL(value);if(u.protocol!=='https:'||u.hostname!==host||u.port||u.username||u.password)throw Error('Invalid provider URL.');location.assign(u.href);}
async function loadAccount(){
  const current=epoch;
  const [data,offers]=await Promise.all([call('entitlements'),call('catalog',{authenticated:false})]);
  if(epoch!==current||!token)return;
  if(!Array.isArray(data.entitlements)||!Array.isArray(offers))throw Error('Invalid billing response.');
  $('rights').replaceChildren(...(data.entitlements.length?data.entitlements.map(row=>text('p',row.product+' · '+row.entitlements.join(', '))):[text('p','No active subscriptions.')]));
  $('catalog').replaceChildren();
  for(const offer of offers){
    const section=text('div','');section.className='offer';section.append(text('h3',offer.name));
    const validPrice=Number.isSafeInteger(offer.unitAmount)&&offer.unitAmount>0&&offer.currency==='usd'&&['month','year'].includes(offer.interval);
    const price=validPrice?money(offer.unitAmount,offer.currency)+' / '+offer.interval:'Unavailable';
    const nativeIntro=offer.introOffer;
    const configured=offer.introPricing;
    const validSandboxIntro=validPrice&&offer.interval==='month'&&nativeIntro?.approved===true&&nativeIntro.billingMode==='test'&&nativeIntro.firstInvoiceAmountMinor===100&&nativeIntro.renewalAmountMinor===offer.unitAmount&&nativeIntro.renewalInterval==='month';
    const plannedAmount=configured?.firstInvoiceAmountMinor??configured?.firstInvoiceSubtotalMinor;
    const plannedRenewal=configured?.renewalAmountMinor??configured?.renewalSubtotalMinor;
    const plannedInterval=configured?.renewalInterval??configured?.interval;
    const validPlanned=validPrice&&offer.interval==='month'&&configured?.configuredPricingApproved===true&&configured.checkoutReady===false&&configured.providerAvailabilityVerified===false&&plannedAmount===100&&plannedRenewal===offer.unitAmount&&plannedInterval==='month';
    let terms;
    try{const u=new URL(offer.termsUrl);if(u.protocol==='https:'&&!u.username&&!u.password)terms=u;}catch{}
    const checkoutAllowed=Boolean(validSandboxIntro&&offer.purchaseStatus==='requires_provider_validation'&&terms);
    if(checkoutAllowed||validPlanned){const amount=checkoutAllowed?nativeIntro.firstInvoiceAmountMinor:plannedAmount;const tax=!checkoutAllowed&&configured.taxAddedAtCheckout===true?' plus applicable tax':'';section.append(text('p','First month '+money(amount,offer.currency)+tax+'; then '+price+(checkoutAllowed?' (sandbox terms)':' · configured pricing; checkout unavailable')));}
    else section.append(text('p',price+(offer.purchaseStatus==='requires_provider_validation'?' · checkout unavailable':'')));
    const purchase=text('button',checkoutAllowed?'Sandbox checkout':'Checkout unavailable');purchase.type='button';purchase.disabled=!checkoutAllowed;
    let consent;
    if(checkoutAllowed){
      const label=text('label','');consent=document.createElement('input');consent.type='checkbox';label.append(consent,document.createTextNode(' I accept the introductory terms and automatic renewal.'));section.append(label);
      const link=text('a','Read terms');link.href=terms.href;link.target='_blank';link.rel='noopener noreferrer';section.append(link);
    }
    purchase.addEventListener('click',async()=>{
      if(epoch!==current||!token||!checkoutAllowed||purchase.disabled)return;
      if(!consent?.checked){status('Review and accept the renewal terms first.');return;}
      purchase.disabled=true;
      try{const body={product:offer.id,introConsent:{acceptsTerms:true,acceptsAutomaticRenewal:true,firstInvoiceAmountMinor:nativeIntro.firstInvoiceAmountMinor,renewalAmountMinor:offer.unitAmount,interval:offer.interval,termsUrl:offer.termsUrl}};
        const result=await call('checkout',{method:'POST',body});if(epoch===current&&token)redirectProvider(result.url,'checkout.stripe.com');
      }catch(e){status(e.message);}finally{purchase.disabled=!checkoutAllowed||epoch!==current||!token;}
    });section.append(purchase);$('catalog').append(section);
  }
  $('auth').hidden=true;$('private').hidden=false;status('Verified account. Sandbox mode.');
}
function authControls(busy){authBusy=busy;$('signin').disabled=busy||!cfg;$('signup').disabled=busy||cfg?.registrationEnabled!==true;}
$('register').addEventListener('submit',async e=>{
  e.preventDefault();if(!cfg||cfg.registrationEnabled!==true||authBusy||token)return;
  const form=e.currentTarget;authControls(true);
  try{
    const r=await fetch(cfg.url+'/auth/v1/signup',{method:'POST',headers:{apikey:cfg.key,'content-type':'application/json'},body:JSON.stringify({email:form.elements.email.value,password:form.elements.password.value}),credentials:'omit',redirect:'error',cache:'no-store'});
    if(!r.ok)throw Error();const data=await r.json();
    if(data?.access_token||data?.refresh_token||data?.session){cfg.registrationEnabled=false;$('register-panel').hidden=true;status('Registration unavailable: email confirmation configuration must be reviewed.');return;}
    status('If eligible, check your email to confirm your account before signing in.');
  }catch{status('Registration unavailable. Try again later.');}finally{form.elements.password.value='';authControls(false);}
});
$('login').addEventListener('submit',async e=>{
  e.preventDefault();if(!cfg||authBusy)return;const form=e.currentTarget;authControls(true);clearSession();const current=epoch;
  try{const r=await fetch(cfg.url+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:cfg.key,'content-type':'application/json'},body:JSON.stringify({email:form.elements.email.value,password:form.elements.password.value}),credentials:'omit',redirect:'error',cache:'no-store'});
    const data=await r.json();if(!r.ok||typeof data.access_token!=='string')throw Error('Sign-in failed. Confirm your email and try again.');
    if(epoch!==current)return;token=data.access_token;await loadAccount();
  }catch(e){clearSession();status(e.message||'Sign-in failed.');}finally{form.elements.password.value='';authControls(false);}
});
$('logout').addEventListener('click',()=>{clearSession();status('Signed out.');});
$('portal').addEventListener('click',async()=>{const current=epoch;try{const result=await call('portal',{method:'POST',body:{}});if(epoch===current&&token)redirectProvider(result.url,'billing.stripe.com');}catch(e){status(e.message);}});
call('config',{authenticated:false}).then(c=>{cfg=c;$('register-panel').hidden=c.registrationEnabled!==true;authControls(false);status('Sign in to continue.');}).catch(()=>status('Sandbox billing is not configured.'));
