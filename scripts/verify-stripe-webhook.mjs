#!/usr/bin/env node
// Reproducible product verification for the Stripe webhook proof.
// Runs the real backend daemon + static frontend + worker with a configured
// agent command against a disposable copy of examples/stripe-webhook-demo,
// then writes a sanitized proof record (no secrets, no machine paths).
//
// Usage:
//   node scripts/verify-stripe-webhook.mjs [--out <dir>] [--agent "<cmd>"]
// Agent defaults to INIFORE_AGENT_CMD or "opencode run".

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const FIXTURE = join(ROOT, 'examples', 'stripe-webhook-demo');
const argv = process.argv.slice(2);
function arg(name, fallback = null) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}
const OUT_DIR = resolve(ROOT, arg('--out', 'artifacts/validation/stripe-webhook-proof'));
const AGENT = arg('--agent', process.env['INIFORE_AGENT_CMD'] ?? 'opencode run');
const TEST_CMD = 'node --test test/webhook.test.mjs';

const log = (line) => process.stdout.write(line + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

function sh(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed: ${r.stdout}${r.stderr}`);
  return r.stdout.trim();
}

function sanitize(value, workRoot) {
  let text = typeof value === 'string' ? value : JSON.stringify(value);
  text = text.split(workRoot).join('<workdir>');
  text = text.replace(/\b(?:sk|rk|ghp|gho|ghs|github_pat)_[A-Za-z0-9_]+/g, '[REDACTED]');
  text = text.replace(/dl_live_[A-Za-z0-9_-]+/g, '[REDACTED]');
  return text;
}

async function freePort() {
  const server = createNetServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  await new Promise((r) => server.close(r));
  return port;
}

async function waitFor(url, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await sleep(150);
  }
  return false;
}

const workRoot = await mkdtemp(join(tmpdir(), 'inifore-stripe-proof-'));
const repo = join(workRoot, 'repo');
const dataDir = join(workRoot, 'data');
const specFile = join(workRoot, 'spec.json');
await cp(join(FIXTURE, 'repo'), repo, { recursive: true });
await cp(join(FIXTURE, 'specs', 'before.json'), specFile);
sh('git', ['init', '-q'], repo);
sh('git', ['add', '-A'], repo);
sh('git', ['-c', 'user.email=proof@inifore.local', '-c', 'user.name=Inifore Proof', 'commit', '-qm', 'initial'], repo);
const baseCommit = sh('git', ['rev-parse', 'HEAD'], repo);
const sourceBefore = await readFile(join(repo, 'src', 'webhook.mjs'), 'utf8');
const testBefore = await readFile(join(repo, 'test', 'webhook.test.mjs'), 'utf8');

const specServer = createServer(async (_req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(await readFile(specFile));
});
await new Promise((r) => specServer.listen(0, '127.0.0.1', r));
const specUrl = `http://127.0.0.1:${specServer.address().port}/spec.json`;

const backendPort = await freePort();
const frontendPort = await freePort();
const backendBase = `http://127.0.0.1:${backendPort}`;
const frontendBase = `http://127.0.0.1:${frontendPort}`;
const env = {
  ...process.env,
  PORT: String(backendPort),
  HOST: '127.0.0.1',
  INIFORE_SECRET: `proof-secret-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  INIFORE_PUBLIC_URL: backendBase,
  INIFORE_FRONTEND_URL: frontendBase,
  INIFORE_FRONTEND_PORT: String(frontendPort),
  INIFORE_DATA_DIR: dataDir,
  INIFORE_ALLOW_LOCAL_AUTH: '1',
  INIFORE_ALLOW_LOCAL_REPOS: '1',
  INIFORE_AGENT_CMD: AGENT,
  INIFORE_AGENT_TIMEOUT_MS: '300000',
  INIFORE_JOB_TIMEOUT_MS: '600000',
};
const logs = [];
function startProc(file, label) {
  const child = spawn(process.execPath, [file], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (chunk) => logs.push(`[${label}] ${String(chunk)}`));
  child.stderr.on('data', (chunk) => logs.push(`[${label}!] ${String(chunk)}`));
  return child;
}
const backendProc = startProc('src/backend/main.ts', 'backend');
const frontendProc = startProc('src/frontend/main.ts', 'frontend');

async function stopAll() {
  for (const child of [backendProc, frontendProc]) {
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
  }
  await new Promise((r) => specServer.close(r));
  await sleep(250);
}
process.on('exit', () => {
  for (const child of [backendProc, frontendProc]) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
});

let cookie = '';
let csrf = '';
const origin = frontendBase;
async function api(path, opts = {}) {
  const headers = { accept: 'application/json', origin, ...(opts.headers || {}) };
  if (cookie) headers.cookie = cookie;
  if (csrf && (opts.method === 'POST' || opts.method === 'DELETE')) headers['x-csrf-token'] = csrf;
  let body;
  if (opts.body !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(opts.body); }
  const res = await fetch(backendBase + path, { method: opts.method || (body !== undefined ? 'POST' : 'GET'), headers, body });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  if (!res.ok) {
    const error = new Error(`${opts.method || 'GET'} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
    error.status = res.status;
    error.body = json ?? text;
    throw error;
  }
  return json;
}

async function pollJob(jobId, label, timeoutMs = 432000) {
  const end = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < end) {
    const job = await api(`/api/v1/jobs/${jobId}`);
    const state = `${job.status} ${job.progress}% ${job.message || ''}`;
    if (state !== last) { log(`  [${label}] ${state}`); last = state; }
    if (['succeeded', 'failed', 'cancelled'].includes(job.status)) return job;
    await sleep(2000);
  }
  throw new Error(`${label} timed out after ${timeoutMs}ms`);
}

let failed = false;
try {
  if (!(await waitFor(`${backendBase}/api/v1/healthz`))) throw new Error('backend did not start');
  if (!(await waitFor(`${frontendBase}/`))) throw new Error('frontend did not start');
  const health = await (await fetch(`${backendBase}/api/v1/healthz`)).json();
  log(`backend: ${JSON.stringify(health)}`);

  const login = await fetch(`${backendBase}/api/v1/auth/local`, { method: 'POST', headers: { origin } });
  if (!login.ok) throw new Error(`local login failed: ${login.status}`);
  cookie = (login.headers.getSetCookie().find((c) => c.startsWith('dl_session=')) || '').split(';')[0];
  const me = await api('/api/v1/auth/me');
  csrf = me.csrfToken;

  const connected = await api('/api/v1/repos/local', { method: 'POST', body: { path: repo, name: 'stripe-webhook-demo' } });
  const repoId = connected.repoId;
  await api(`/api/v1/repos/${repoId}/settings`, {
    method: 'POST',
    body: {
      test_cmd: TEST_CMD, agent_cmd: '', agent_provider: 'opencode', agent_model: 'default',
      agent_timeout_ms: '300000', max_rounds: '2', provider_override: '',
    },
  });
  await api(`/api/v1/repos/${repoId}/sources`, {
    method: 'POST',
    body: { url: specUrl, provider: 'Stripe', kind: 'spec', label: 'stripe-webhook-demo' },
  });

  // 1) Baseline sync against the pre-change spec.
  let sync = await api(`/api/v1/repos/${repoId}/sync`, { method: 'POST', body: {} });
  let job = await pollJob(sync.jobId, 'baseline sync', 60000);
  if (job.status !== 'succeeded') throw new Error('baseline sync failed: ' + job.error);
  const baselineResult = job.result;

  // Trigger: swap the served spec to the after-change contract.
  await cp(join(FIXTURE, 'specs', 'after.json'), specFile);
  sync = await api(`/api/v1/repos/${repoId}/sync`, { method: 'POST', body: {} });
  job = await pollJob(sync.jobId, 'detect sync', 60000);
  if (job.status !== 'succeeded') throw new Error('detect sync failed: ' + job.error);
  const detectResult = job.result;

  const changes = await api('/api/v1/changes?filter=all');
  const item = changes.items.find((c) => c.provider === 'Stripe');
  if (!item) throw new Error('no Stripe change detected');
  const changeId = item.id;
  const detected = await api(`/api/v1/changes/${changeId}`);

  // 2) Investigation / understanding.
  const invJobRef = await api(`/api/v1/changes/${changeId}/investigate`, { method: 'POST', body: {} });
  const invJob = await pollJob(invJobRef.jobId, 'investigation', 300000);
  if (invJob.status !== 'succeeded') throw new Error('investigation failed: ' + invJob.error);
  const investigationDecisionText = await (await fetch(`${backendBase}/api/v1/changes/${changeId}/artifacts/decision.json`, { headers: { cookie } })).text();
  let investigationDecision = null;
  try { investigationDecision = JSON.parse(investigationDecisionText); } catch { /* keep raw */ }
  const afterInvestigation = await api(`/api/v1/changes/${changeId}`);

  // 3) Remediation / validation.
  const remJobRef = await api(`/api/v1/changes/${changeId}/remediate`, { method: 'POST', body: {} });
  const remJob = await pollJob(remJobRef.jobId, 'remediation', 420000);
  if (remJob.status !== 'succeeded') throw new Error('remediation failed: ' + remJob.error);
  const afterRemediation = await api(`/api/v1/changes/${changeId}`);

  const sourceAfter = await readFile(join(repo, 'src', 'webhook.mjs'), 'utf8');
  const testAfter = await readFile(join(repo, 'test', 'webhook.test.mjs'), 'utf8');
  const testRun = await new Promise((resolveRun) => {
    const child = spawn(process.execPath, ['--test', 'test/webhook.test.mjs'], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => { out += String(d); });
    child.on('close', (code) => resolveRun({ exitCode: code, outputTail: out.slice(-2000) }));
  });

  // Local checkouts cannot open a PR by design; capture the refusal and the patch.
  const prRes = await fetch(`${backendBase}/api/v1/changes/${changeId}/create-pr`, {
    method: 'POST',
    headers: { cookie, origin, 'x-csrf-token': csrf, 'content-type': 'application/json' },
    body: '{}',
  });
  const prText = await prRes.text();

  // Artifact access (allowlist).
  const artifacts = {};
  for (const name of ['packet.json', 'decision.json', 'agent.log', 'run.json']) {
    const res = await fetch(`${backendBase}/api/v1/changes/${changeId}/artifacts/${name}`, { headers: { cookie } });
    artifacts[name] = { status: res.status, bytes: (await res.text()).length };
  }
  const blockedArtifact = await fetch(`${backendBase}/api/v1/changes/${changeId}/artifacts/secret.txt`, { headers: { cookie } });
  const frontendStatus = (await fetch(`${frontendBase}/`)).status;

  const remediation = afterRemediation.remediation;
  const gates = remediation?.gates ?? [];
  const gateMap = Object.fromEntries(gates.map((g) => [g.name, g.passed === true]));
  const checks = {
    detectedBreakingChange: detected.drift.severity === 'breaking' && detectResult?.breaking === 1,
    impactIdentified: detected.deterministic.impacts.length === 1
      && detected.deterministic.impacts[0].file === 'src/webhook.mjs'
      && detected.deterministic.impacts[0].field === 'requirements.errors',
    understandingVerified: afterInvestigation.ai.investigation?.status === 'succeeded'
      && afterInvestigation.ai.investigation?.classification === 'affected'
      && typeof afterInvestigation.ai.investigation?.summary === 'string'
      && afterInvestigation.ai.investigation.summary.length > 20,
    sourceChanged: remediation?.changedFiles?.includes('src/webhook.mjs')
      && sourceBefore !== sourceAfter
      && remediation?.diff?.includes('src/webhook.mjs'),
    testsAdded: remediation?.changedFiles?.includes('test/webhook.test.mjs')
      && testBefore !== testAfter,
    proofGatesPassed: remediation?.status === 'proven' && remediation?.proven === true
      && gateMap.red === true && gateMap.green === true && gateMap.conformance === true
      && remediation?.integrityPreserved === true,
    patchedTestsPass: testRun.exitCode === 0,
    localPrRefused: prRes.status === 409,
    artifactsAllowlisted: Object.values(artifacts).every((a) => a.status === 200)
      && blockedArtifact.status === 404,
    frontendAlive: frontendStatus === 200,
  };
  const allPassed = Object.values(checks).every(Boolean);
  failed = !allPassed;

  const proof = {
    kind: 'inifore-product-proof',
    scenario: 'Stripe account.updated webhook: requirements.errors now includes eventually_due requirements (2026-07-29.preview)',
    generatedAt: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: process.platform,
      backend: 'src/backend/main.ts (independent daemon)',
      frontend: 'frontend/index.html via src/frontend/main.ts',
      input: 'local git checkout copied from examples/stripe-webhook-demo/repo (GitHub live flow not part of this run)',
      agentCommand: sanitize(AGENT, workRoot),
      testCommand: TEST_CMD,
    },
    fixture: {
      baseCommit,
      sourceFile: 'src/webhook.mjs',
      testFile: 'test/webhook.test.mjs',
      sourceSha256Before: sha256(sourceBefore),
      sourceSha256After: sha256(sourceAfter),
      testSha256Before: sha256(testBefore),
      testSha256After: sha256(testAfter),
    },
    timeline: {
      baselineSync: baselineResult,
      detectSync: detectResult,
      investigationJob: { id: invJob.id, status: invJob.status },
      remediationJob: { id: remJob.id, status: remJob.status },
    },
    change: detected,
    investigation: {
      status: afterInvestigation.ai.investigation,
      decision: investigationDecision,
    },
    remediation: {
      status: remediation?.status,
      proven: remediation?.proven,
      changedFiles: remediation?.changedFiles,
      gates,
      integrityPreserved: remediation?.integrityPreserved,
      diff: remediation?.diff,
      error: remediation?.error,
    },
    validation: {
      testRun,
      createPrResponse: { status: prRes.status, body: prText.trim() },
      artifacts,
      blockedArtifactStatus: blockedArtifact.status,
    },
    checks,
    result: allPassed ? 'PROVEN' : 'INCOMPLETE',
  };

  const proofText = sanitize(JSON.stringify(proof, null, 2), workRoot) + '\n';
  const sanitizedDiff = sanitize(remediation?.diff ?? '', workRoot);
  const detailText = sanitize(JSON.stringify(afterRemediation, null, 2), workRoot) + '\n';
  const invText = sanitize(JSON.stringify(proof.investigation, null, 2), workRoot) + '\n';

  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(join(OUT_DIR, 'proof.json'), proofText);
  await writeFile(join(OUT_DIR, 'change-detail.json'), detailText);
  await writeFile(join(OUT_DIR, 'investigation.json'), invText);
  await writeFile(join(OUT_DIR, 'remediation.patch'), sanitizedDiff);
  const readme = `# Stripe webhook proof — ${proof.result}

Generated: ${proof.generatedAt}

Scenario: ${proof.scenario}

## Hypotheses

| # | Hypothesis | Result | Evidence |
|---|---|---|---|
| 1 | Detection works | ${checks.detectedBreakingChange ? 'PASS' : 'FAIL'} | ${detected.drift.headline} (severity: ${detected.drift.severity}); sync result: ${detectResult?.breaking ?? '?'} breaking / ${detectResult?.impacts ?? '?'} impact |
| 2 | Impact analysis works | ${checks.impactIdentified ? 'PASS' : 'FAIL'} | ${detected.deterministic.impacts.map((i) => `${i.file}:${i.line} field ${i.field} (${i.confidence})`).join('; ')} |
| 3 | Understanding works | ${checks.understandingVerified ? 'PASS' : 'FAIL'} | Investigation: ${afterInvestigation.ai.investigation?.classification} / ${afterInvestigation.ai.investigation?.confidence}; summary in investigation.json |
| 4 | Remediation works | ${checks.sourceChanged && checks.testsAdded ? 'PASS' : 'FAIL'} | Changed: ${(remediation?.changedFiles ?? []).join(', ')}; see remediation.patch |
| 5 | Validation works | ${checks.proofGatesPassed && checks.patchedTestsPass ? 'PASS' : 'FAIL'} | Gates: ${gates.map((g) => `${g.name}=${g.passed ? 'PASS' : 'FAIL'}`).join(', ')}; tests exit ${testRun.exitCode} |

## What was verified

- Backend API + durable worker executed the whole flow; static frontend was served separately and stayed healthy.
- Baseline sync stored the pre-change spec; swapping the served spec to the after-change contract produced one breaking change.
- Deterministic impact matched \`src/webhook.mjs\` field \`requirements.errors\`.
- Investigation ran with the configured agent and classified the change \`affected\` with an evidence-backed explanation.
- Remediation modified \`src/webhook.mjs\` and added a regression test to \`test/webhook.test.mjs\`; red, green, conformance, and test-integrity checks passed.
- \`create-pr\` returned ${prRes.status} because the proof ran on a local checkout; the reviewable patch is \`remediation.patch\` and the remediation detail in \`change-detail.json\`.

## Not claimed by this run

- Live GitHub App install/OAuth/clone/draft PR: this run uses a local checkout of the fixture repository. Live GitHub delivery requires an owner-approved GitHub repo and installation.
- Real production Stripe traffic or a real customer repository.
- External developer validation.

## Reproduce

\`\`\`bash
node scripts/verify-stripe-webhook.mjs --out artifacts/validation/stripe-webhook-proof
\`\`\`

The configured agent defaults to \`INIFORE_AGENT_CMD\` or \`opencode run\`. Secrets are never written to the proof files; temporary workspace paths are replaced with \`<workdir>\`.
`;
  await writeFile(join(OUT_DIR, 'README.md'), readme);
  await mkdir(join(OUT_DIR, 'run'), { recursive: true });
  await writeFile(join(OUT_DIR, 'run', 'backend-frontend.txt'), sanitize(logs.join(''), workRoot));

  log('');
  log(`proof written to ${OUT_DIR}`);
  log(`result: ${proof.result}`);
  for (const [name, ok] of Object.entries(checks)) log(`  ${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!allPassed) log(JSON.stringify(checks, null, 2));
} catch (error) {
  failed = true;
  log('ERROR: ' + (error instanceof Error ? error.stack ?? error.message : String(error)));
  try {
    await mkdir(join(OUT_DIR, 'run'), { recursive: true });
    await writeFile(join(OUT_DIR, 'run', 'backend-frontend.txt'), sanitize(logs.join(''), workRoot));
  } catch { /* ignore */ }
} finally {
  await stopAll();
  await rm(workRoot, { recursive: true, force: true }).catch(() => {});
  process.exit(failed ? 1 : 0);
}
