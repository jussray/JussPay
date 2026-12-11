import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyStagingMain} from '../scripts/verify-staging-main.mjs';

const sha='a'.repeat(40);
const args={repo:'jussray/JussPay',sha,token:'synthetic-test-token'};
const body={ref:'refs/heads/main',object:{type:'commit',sha}};
const reply=(obj=body,status=200)=>new Response(JSON.stringify(obj),{status});

test('reads exactly the authorized private-repository main ref using the short-lived token',async()=>{
  const result=await verifyStagingMain({...args,fetchImpl:async (url,opts)=>{
    assert.equal(url,'https://api.github.com/repos/jussray/JussPay/git/ref/heads/main');
    assert.equal(opts.method,'GET');
    assert.equal(opts.redirect,'error');
    assert.ok(opts.signal);
    assert.equal(opts.headers.authorization,'Bearer synthetic-test-token');
    return reply();
  }});
  assert.equal(result,true);
});

test('invalid identity never causes even a GitHub request',async()=>{
  let calls=0;
  for(const item of [{repo:'some/other'},{sha:'a'},{sha:'0'.repeat(40)},{token:''}]){
    assert.equal(await verifyStagingMain({...args,...item,fetchImpl:async()=>{calls++;return reply();}}),false);
  }
  assert.equal(calls,0);
});

test('missing permission, changed main, wrong refs and malformed provider output block staging',async()=>{
  const failures=[
    ()=>reply({},401),
    ()=>reply({},404),
    ()=>reply({...body,object:{type:'commit',sha:'b'.repeat(40)}}),
    ()=>reply({...body,ref:'refs/heads/not-main'}),
    ()=>reply({...body,object:{type:'tag',sha}}),
    ()=>new Response('not json'),
    ()=>{throw Error('simulated network failure');},
  ];
  for(const fetchImpl of failures)assert.equal(await verifyStagingMain({...args,fetchImpl}),false);
});
