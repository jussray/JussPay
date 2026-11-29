// Fail-closed public Worker deployment check. No Cloudflare access, writes, or secrets.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const validUuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const result = (ok,reason=null) => ({ok,reason});

export function verifyPublicRelease({html,manifest,config}={}) {
  if (!manifest || manifest.schema!=='jusspay/live-immersive-html@v1' ||
      manifest.hostname!=='jusspay.jussco.company' || !validUuid(manifest.versionId) ||
      !/^[a-f0-9]{64}$/.test(manifest.sha256||'') || !Number.isSafeInteger(manifest.bytes) || manifest.bytes<1)
    return result(false,'source_manifest_invalid');
  if (typeof html!=='string' || !html.length) return result(false,'source_empty');
  if (!/^\s*<!doctype html\s*>/i.test(html) || !/<body[\s>]/i.test(html) || !/<\/html>\s*$/i.test(html))
    return result(false,'source_invalid_html');
  if (Buffer.byteLength(html,'utf8')!==manifest.bytes ||
      createHash('sha256').update(html,'utf8').digest('hex')!==manifest.sha256)
    return result(false,'source_hash_mismatch');
  if (!config || config.name!=='jusspay-public' || config.main!=='./worker.mjs' ||
      config.workers_dev!==false || config.preview_urls!==false ||
      config.assets?.directory!=='./public' || config.assets?.binding!=='ASSETS' ||
      config.assets?.run_worker_first!==true || !Array.isArray(config.services))
    return result(false,'public_worker_configuration_invalid');
  const auth=config.services.filter(b=>b?.binding==='AUTH');
  if(auth.length!==1 || auth[0].service!=='jusspay-auth')return result(false,'private_auth_binding_invalid');
  return result(true);
}

export function verifyPublicReleaseFiles(root=new URL('../',import.meta.url)) {
  try{
    const html=readFileSync(new URL('site/public/index.html',root),'utf8');
    const manifest=JSON.parse(readFileSync(new URL('site/production-html.lock.json',root),'utf8'));
    const config=JSON.parse(readFileSync(new URL('site/wrangler.jsonc',root),'utf8'));
    return verifyPublicRelease({html,manifest,config});
  }catch{return result(false,'source_files_unavailable');}
}

if (process.argv[1] && fileURLToPath(import.meta.url)===resolve(process.argv[1])) {
  const check=verifyPublicReleaseFiles();
  if(!check.ok) {
    console.error(`Public deploy blocked: ${check.reason}. Reconcile reviewed immersive HTML first.`);
    process.exitCode=1;
  }else console.log('Public release source matches reviewed live HTML digest and private AUTH binding.');
}
