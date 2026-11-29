import { pathToFileURL } from 'node:url';

const repo = 'jussray/JussPay';
const shaPattern = /^[a-f0-9]{40}$/;
const id = value => Number.isSafeInteger(value) && value > 0;
const workflow = 'Verify JussPay';
const checkout = 'Run actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1';
const expectedPath = '.github/workflows/verify.yml';
const read = (obj, name) => Object.hasOwn(obj ?? {}, name) ? obj[name] : undefined;

export function classifyFailure({ event, currentHead, response }) {
  const run = event?.workflow_run;
  const result = (route) => ({ schema: 'jusspay/ci-repair@v1', route, livePaymentsVerified: false, productionMutation: false });
  if (event?.repository?.full_name !== repo || run?.repository?.full_name !== repo || run?.head_repository?.full_name !== repo ||
      run?.path !== expectedPath || run?.name !== workflow || run?.event !== 'push' ||
      run?.head_branch !== 'main' || run?.status !== 'completed' || run?.conclusion !== 'failure' ||
      !shaPattern.test(run?.head_sha ?? '') || run.head_sha !== currentHead || !id(run.id)) return result('ignore');
  if (run.run_attempt !== 1) return result('manual_after_retry');
  if (response?.total_count !== 1 || !Array.isArray(response.jobs) || response.jobs.length !== 1) return result('manual_incomplete_job_evidence');
  const [job] = response.jobs;
  if (job?.head_sha !== currentHead || job?.run_id !== run.id || job?.run_attempt !== 1 || !id(job?.id) ||
      job.name !== 'verify' || job.status !== 'completed' || job.conclusion !== 'failure' || !Array.isArray(job.steps)) {
    return result('manual_incomplete_job_evidence');
  }
  const failing = job.steps.filter(s => s?.conclusion === 'failure');
  const setupFailed = failing.length === 1 && failing[0].name === checkout &&
    !job.steps.some(s => /^Run npm (run check|test)$/.test(s?.name ?? '') && s.conclusion !== 'skipped');
  if (!setupFailed) return result('source_repair_review');
  return { ...result('rerun_checkout_once'), runId: run.id, jobId: job.id, headSha: currentHead };
}

async function main() {
  const { readFile, appendFile } = await import('node:fs/promises');
  const { GITHUB_EVENT_PATH, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL } = process.env;
  if (GITHUB_REPOSITORY !== repo || GITHUB_API_URL !== 'https://api.github.com' || !GITHUB_TOKEN) throw Error('Unexpected Actions identity');
  const event = JSON.parse(await readFile(GITHUB_EVENT_PATH, 'utf8'));
  const run = read(event, 'workflow_run');
  let outcome = { route: 'ignore', livePaymentsVerified: false };
  if (id(run?.id) && run?.head_repository?.full_name === repo && run?.repository?.full_name === repo) {
    const api = async (path) => {
      const r = await fetch(GITHUB_API_URL + '/repos/' + repo + path, {
        headers: { authorization: 'Bearer ' + GITHUB_TOKEN, accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
        redirect: 'error', signal: AbortSignal.timeout(10000)
      });
      if (!r.ok) throw Error('GitHub read failed: ' + r.status);
      return r.json();
    };
    const [{ object }, jobs] = await Promise.all([api('/git/ref/heads/main'), api('/actions/runs/' + run.id + '/jobs?per_page=20')]);
    outcome = classifyFailure({ event, currentHead: object?.sha, response: jobs });
  }
  if (outcome.route === 'rerun_checkout_once') await appendFile(GITHUB_OUTPUT, 'retry=true\njob_id=' + outcome.jobId + '\nrun_id=' + outcome.runId + '\nhead=' + outcome.headSha + '\n');
  await appendFile(GITHUB_STEP_SUMMARY, '### JussPay CI repair route\n\n- Result: `' + outcome.route + '`\n- Payment verification: not established.\n- No Stripe, Worker, or customer-data changes.\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
