import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyFailure } from '../scripts/ci-repair-lane.mjs';
const fixtures = () => {
  const repo = {full_name:'jussray/JussPay'}, head = 'a'.repeat(40);
  const run = { repository:repo, head_repository:repo, name:'Verify JussPay', path:'.github/workflows/verify.yml', event:'push',
    head_branch:'main', head_sha:head, status:'completed', conclusion:'failure', id:1234, run_attempt:1 };
  const job = {id:2345,run_id:1234,run_attempt:1,head_sha:head,name:'verify',status:'completed',conclusion:'failure',
    steps:[{name:'Run actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',conclusion:'failure'},
      {name:'Run npm run check',conclusion:'skipped'},{name:'Run npm test',conclusion:'skipped'}]};
  return {event:{repository:repo,workflow_run:run},currentHead:head,response:{total_count:1,jobs:[job]}};
};
test('a first-attempt checkout failure yields a bounded GitHub job retry, never payment proof', () => {
  const result=classifyFailure(fixtures());
  assert.equal(result.route,'rerun_checkout_once');
  assert.equal(result.jobId,2345);
  assert.equal(result.headSha,'a'.repeat(40));
  assert.equal(result.livePaymentsVerified,false);
  assert.equal(result.productionMutation,false);
});
test('fork, stale head, wrong workflow and PR failures cannot retry', () => {
  for(const edit of [
    f=>{f.event.workflow_run.head_repository={full_name:'other/JussPay'};},
    f=>{f.currentHead='b'.repeat(40);},
    f=>{f.event.workflow_run.path='.github/workflows/other.yml';},
    f=>{f.event.workflow_run.event='pull_request';}
  ]){const f=fixtures();edit(f);assert.equal(classifyFailure(f).route,'ignore');}
});
test('later attempts, incomplete evidence and source failures never retry', () => {
  const f=fixtures(),job=f.response.jobs[0];
  job.steps[0].conclusion='success';
  job.steps[1].conclusion='failure';
  assert.equal(classifyFailure(f).route,'source_repair_review');
  f.response.total_count=2;
  assert.equal(classifyFailure(f).route,'manual_incomplete_job_evidence');
  f.event.workflow_run.run_attempt=2;
  assert.equal(classifyFailure(f).route,'manual_after_retry');
});
