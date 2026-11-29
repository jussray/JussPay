import test from 'node:test';
import assert from 'node:assert/strict';
import { readStableServing } from '../scripts/cloudflare-serving-bindings.mjs';

const deploymentId='11111111-1111-4111-8111-111111111111';
const versionId='22222222-2222-4222-8222-222222222222';
const another='33333333-3333-4333-8333-333333333333';
function fixture({ split=false, move=false, wrong=false }={}) {
  const calls=[];
  const read=async path=>{
    calls.push(path);
    if(path==='worker/deployments?per_page=1'){
      const versions=split?[{version_id:versionId,percentage:70},{version_id:another,percentage:30}]:
        [{version_id:versionId,percentage:100}];
      return {deployments:[{id:move&&calls.length===3?another:deploymentId,versions}]};
    }
    assert.equal(path,'worker/versions/'+versionId);
    return {id:wrong?another:versionId,resources:{bindings:[]}};
  };
  return {read,calls};
}
test('matches a unique serving version on either side of the binding read',async()=>{
  const {read,calls}=fixture();
  assert.deepEqual(await readStableServing(read,'worker'),{deploymentId,versionId,bindings:[]});
  assert.deepEqual(calls,['worker/deployments?per_page=1','worker/versions/'+versionId,'worker/deployments?per_page=1']);
});
test('split traffic, wrong provider version, and movement never pass',async()=>{
  for(const [option,reason] of [['split','single_serving_version_unverified'],['wrong','version_bindings_unverified'],['move','serving_deployment_changed']]){
    await assert.rejects(readStableServing(fixture({[option]:true}).read,'worker'),new RegExp(reason));
  }
});
