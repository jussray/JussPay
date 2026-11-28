/** Read-only, server-side adapter for JussPay's existing HTTP contract.
 * A response is not a signed entitlement or an authorization decision.
 */
export class JussPayClient {
  #origin; #fetch;
  constructor({baseUrl,fetchImpl=globalThis.fetch}) {
    let url;
    try {url=new URL(baseUrl);}catch{throw Error('invalid_origin');}
    if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash||typeof baseUrl!=='string'||/[?#]/.test(baseUrl))throw Error('invalid_origin');
    if(typeof fetchImpl!=='function')throw Error('invalid_fetch');
    this.#origin=url.origin;this.#fetch=fetchImpl;
  }
  async #get(path,token) {
    const headers=new Headers({accept:'application/json'});
    if(token!==undefined)headers.set('authorization',`Bearer ${token}`);
    let res;
    try{res=await this.#fetch(this.#origin+path,{method:'GET',headers,redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(10000)});}catch{throw Error('jusspay_unavailable');}
    if(!res.ok)throw Error(`jusspay_http_${res.status}`);
    if(!/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')||''))throw Error('invalid_response');
    try{return await res.json();}catch{throw Error('invalid_response');}
  }
  async catalog(){
    const rows=await this.#get('/catalog');
    if(!Array.isArray(rows)||rows.some(r=>!r||typeof r.id!=='string'||!r.id||typeof r.name!=='string'))throw Error('invalid_catalog');
    return rows;
  }
  async entitlements(token){
    if(typeof token!=='string'||!token||token.length>8185||!/^[A-Za-z0-9._~+\/-]+=*$/.test(token))throw Error('invalid_token');
    const data=await this.#get('/entitlements',token);
    if(!data||!Array.isArray(data.entitlements)||data.entitlements.some(r=>!r||typeof r.product!=='string'||!r.product||!Array.isArray(r.entitlements)||r.entitlements.some(e=>typeof e!=='string'||!e)||!Number.isFinite(r.until)))throw Error('invalid_entitlements');
    return data.entitlements;
  }
}
