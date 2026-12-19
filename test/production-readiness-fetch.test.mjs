import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchJussPayProduction} from '../scripts/production-readiness.mjs';
const accountId='a'.repeat(32),zoneId='b'.repeat(32);

test('read-only Cloudflare scan aggregates five Workers and routes without returning credentials',async()=>{
  const paths=[];
  const versionId='22222222-2222-4222-8222-222222222222', deploymentId='11111111-1111-4111-8111-111111111111';
  const response=await fetchJussPayProduction({accountId,zoneId,token:'test-token-only',expectedReleaseSha:'b'.repeat(40),fetchImpl:async (url,options)=>{
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.authorization,'Bearer test-token-only');
    paths.push(url);
    const path=new URL(url).pathname;
    assert.ok(!path.endsWith('/settings'));
    const result=path.endsWith('/versions/'+versionId)?{id:versionId,resources:{bindings:[{name:'RELEASE_SHA',type:'plain_text',text:'a'.repeat(40)},{name:'EXAMPLE_SECRET',type:'secret_text'},{name:'JBH_LIVE_CHARGES_APPROVED',type:'plain_text',text:'false'}]}}:path.endsWith('/workers/routes')?[]:{deployments:[{id:deploymentId,versions:[{version_id:versionId,percentage:100}]}]};
    return Response.json({success:true,result});
  }});
  assert.equal(paths.length,16);
  assert.equal(response.servingWorkers.jusspay.versionId,versionId);
  assert.equal(response.readOnly,true);
  assert.equal(response.releaseShaMatch,false);
  assert.ok(response.blockers.includes('release_sha_mismatch'));
  assert.equal(response.configurationReady,false);
  assert.ok(response.blockers.includes('beauty_founder_approval_binding_missing'));
  assert.ok(response.blockers.includes('beauty_emergency_state_binding_missing'));
  assert.equal(response.effectiveAuthorityVerified,false);
  assert.ok(!JSON.stringify(response).includes('test-token-only'));
});
test('failed or unauthorized Cloudflare reads fail closed without returning secrets',async()=>{
  const report=await fetchJussPayProduction({accountId,zoneId,token:'private-read-key',fetchImpl:async()=>new Response('',{status:403})});
  assert.equal(report.configurationReady,false);
  assert.equal(report.liveChargingVerified,false);
  assert.ok(report.blockers.includes('payment_worker_deployed'));
  assert.ok(!JSON.stringify(report).includes('private-read-key'));
  await assert.rejects(()=>fetchJussPayProduction({accountId:'bad',zoneId,token:'secret',fetchImpl:async()=>Response.json({success:true,result:[]})}),/Missing read-only/);
});
