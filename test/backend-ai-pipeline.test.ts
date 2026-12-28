import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { loadConfig } from '../src/backend/config.ts';
import { openDatabase } from '../src/backend/db.ts';
import { investigateDrift } from '../src/backend/pipeline/investigate.ts';
import { remediateDrift } from '../src/backend/pipeline/remediate.ts';
import { resolveAiForRun, saveByokCredential, setWorkspaceAiMode } from '../src/backend/ai/credentials.ts';

const exec = promisify(execFile);
const FIXTURE = join(import.meta.dirname, '..', 'examples', 'stripe-demo');

async function git(repo: string, args: readonly string[]): Promise<string> {
  const { stdout } = await exec('git', [...args], { cwd: repo, maxBuffer: 16 * 1024 * 1024 });
  return stdout.trim();
}

function chatCompletion(body: Record<string, unknown>): Response {
  return new Response(JSON.stringify({
    id: 'chatcmpl-test', object: 'chat.completion', model: 'gpt-4o-mini',
    choices: [{ index: 0, message: body, finish_reason: body['tool_calls'] ? 'tool_calls' : 'stop' }],
    usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
  }), { status: 200, headers: { 'content-type': 'application/json' } });
}

test('hosted BYOK pipeline: investigate, remediate, enforce proof gates and record usage without an external agent command', { timeout: 180_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'dl-hosted-ai-'));
  const repo = join(root, 'repo');
  const db = openDatabase(':memory:');
  try {
    await cp(join(FIXTURE, 'repo'), repo, { recursive: true });
    await git(repo, ['init', '-q']);
    await git(repo, ['config', 'user.email', 'test@example.com']);
    await git(repo, ['config', 'user.name', 'Test']);
    await git(repo, ['add', '-A']);
    await git(repo, ['commit', '-qm', 'initial']);
    const oldSpec = await readFile(join(FIXTURE, 'specs', 'old.json'), 'utf8');
    const sourceId = 'Stripe:spec:sandbox:r1:abc123';
    const artifacts = await readFile(join(FIXTURE, 'artifacts', 'drift.json'), 'utf8');
    const parsed = JSON.parse(artifacts) as { events: Array<Record<string, unknown>>; impacts: Array<Record<string, unknown>> };
    const events = parsed.events.map((e) => ({ ...e, source: sourceId }));
    const impacts = parsed.impacts.map((i) => ({ ...i, event: { ...(i.event as Record<string, unknown>), source: sourceId } }));

    const config = loadConfig({
      DRIFTLOCK_SECRET: 'hosted-ai-secret',
      DRIFTLOCK_DATA_DIR: root,
      DRIFTLOCK_AGENT_CMD: undefined,
      DRIFTLOCK_TEST_CMD: 'node --test test/',
      OPENAI_API_KEY: undefined,
      OPENAI_MODEL: undefined,
    });
    db.prepare('INSERT INTO users (id, login, created_at) VALUES (?, ?, ?)').run('u1', 'u1', new Date().toISOString());
    db.prepare(`INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, default_branch, monitoring, created_at, test_cmd)
      VALUES ('r1', 'u1', 'local', 'o', 'r', 'o/r', ?, 'main', 1, ?, 'node --test test/')`).run(repo, new Date().toISOString());
    db.prepare(`INSERT INTO evidence (id, repo_id, source_id, provider, kind, hash, fetched_at, url, body)
      VALUES ('ev1', 'r1', ?, 'Stripe', 'spec', 'oldhash', ?, 'http://127.0.0.1:9/spec.json', ?)`)
      .run(sourceId, new Date().toISOString(), oldSpec);

    const event = {
      id: 'Stripe:spec:sandbox#oldhash..newhash',
      provider: 'Stripe', sourceId, sourceKind: 'spec', signal: 'spec',
      detectedAt: new Date().toISOString(), status: 'new',
      summary: 'Stripe: 1 breaking, 2 info',
      before: { snapshotId: 'Stripe:spec#oldhash', hash: 'oldhash', fetchedAt: new Date().toISOString(), url: 'http://127.0.0.1:9/spec.json' },
      after: { snapshotId: 'Stripe:spec#newhash', hash: 'newhash', fetchedAt: new Date().toISOString(), url: 'http://127.0.0.1:9/spec.json' },
      drift: events, citations: [sourceId],
    };
    db.prepare(`INSERT INTO drift_events (id, repo_id, user_id, provider, event_key, source_id, source_kind, summary, severity, detected_at, payload, impacts, created_at)
      VALUES ('d1', 'r1', 'u1', 'Stripe', 'k1', ?, 'spec', 'Stripe: 1 breaking, 2 info', 'breaking', ?, ?, ?, ?)`)
      .run(sourceId, event.detectedAt, JSON.stringify(event), JSON.stringify(impacts), event.detectedAt);

    await mkdir(join(root, 'runs', 'r1'), { recursive: true });
    await writeFile(join(root, 'runs', 'r1', 'contracts.json'), JSON.stringify({
      repo, capturedAt: new Date().toISOString(), filesScanned: 1,
      contracts: [{
        file: 'src/invoice.mjs', line: 11, source: 'property-access', provider: 'Stripe',
        target: 'https://api.stripe.com/v1/invoices', snippet: 'data.data[0].amount_paid',
        fields: [{ path: 'amount_paid', type: 'unknown', line: 11 }],
      }],
      counts: { 'property-access': 1 },
    }, null, 2));

    saveByokCredential(db, {
      userId: 'u1', provider: 'openai', model: 'gpt-4o-mini',
      apiKey: 'sk-test-hosted-key-abcdef', secret: config.secret,
    });
    setWorkspaceAiMode(db, 'u1', 'byok');

    const decision = {
      repo: 'o/r', eventId: event.id, provider: 'Stripe', classification: 'affected',
      confidence: 'high', summary: 'amount_paid changed from integer to object; formatAmount must handle both.',
      citations: [sourceId], impactedFiles: ['src/invoice.mjs'], nextAction: 'remediate',
    };
    const invFetch: typeof fetch = async () => chatCompletion({ role: 'assistant', content: JSON.stringify(decision) });
    const aiInvestigate = resolveAiForRun({
      db, config, userId: 'u1', repoId: 'r1', driftId: 'd1', stage: 'investigate', fetchImpl: invFetch,
    });
    assert.equal(aiInvestigate?.mode, 'byok');

    const invResult = await investigateDrift(
      { db, config, agentCmd: 'false', ai: aiInvestigate },
      db.prepare('SELECT * FROM drift_events WHERE id = ?').get('d1') as Parameters<typeof investigateDrift>[1],
      db.prepare('SELECT * FROM repos WHERE id = ?').get('r1') as Parameters<typeof investigateDrift>[2],
      () => {},
    );
    assert.equal(invResult.classification, 'affected');
    assert.equal(invResult.status, 'succeeded');
    const invUsage = db.prepare('SELECT * FROM ai_usage WHERE user_id = ? AND stage = ?').all('u1', 'investigate') as Array<{ total_tokens: number; mode: string }>;
    assert.equal(invUsage.length, 1);
    assert.equal(invUsage[0]?.total_tokens, 150);
    assert.equal(invUsage[0]?.mode, 'byok');
    const invMeta = db.prepare('SELECT run_meta FROM investigations WHERE drift_id = ?').get('d1') as { run_meta: string };
    assert.match(invMeta.run_meta, /hosted:byok:openai/);
    assert.doesNotMatch(invMeta.run_meta, /sk-test-hosted-key/);

    const fixOld = `export function formatAmount(amountPaid) {\n  if (typeof amountPaid !== 'number') return String(amountPaid);\n  return \`$\${(amountPaid / 100).toFixed(2)}\`;\n}`;
    const fixNew = `export function formatAmount(amountPaid) {\n  if (amountPaid !== null && typeof amountPaid === 'object') {\n    return formatAmount(amountPaid.amount ?? 0);\n  }\n  if (typeof amountPaid !== 'number') return String(amountPaid);\n  return \`$\${(amountPaid / 100).toFixed(2)}\`;\n}`;
    const appendTestOld = `test('firstInvoiceLine renders first invoice', async () => {`;
    const appendTestNew = `test('formatAmount handles an object amount_paid', () => {\n  assert.equal(formatAmount({ amount: 4200, currency: 'usd' }), '$42.00');\n});\n\ntest('firstInvoiceLine renders first invoice', async () => {`;
    let remCalls = 0;
    const remFetch: typeof fetch = async () => {
      remCalls += 1;
      if (remCalls === 1) {
        return chatCompletion({
          role: 'assistant', content: null,
          tool_calls: [
            {
              id: 'call_1', type: 'function',
              function: { name: 'apply_patch', arguments: JSON.stringify({ path: 'src/invoice.mjs', oldString: fixOld, newString: fixNew }) },
            },
            {
              id: 'call_2', type: 'function',
              function: { name: 'apply_patch', arguments: JSON.stringify({ path: 'test/invoice.test.mjs', oldString: appendTestOld, newString: appendTestNew }) },
            },
          ],
        });
      }
      return chatCompletion({ role: 'assistant', content: 'done' });
    };
    const aiRemediate = resolveAiForRun({
      db, config, userId: 'u1', repoId: 'r1', driftId: 'd1', stage: 'remediate', fetchImpl: remFetch,
    });
    const remResult = await remediateDrift(
      { db, config, agentCmd: 'false', ai: aiRemediate },
      db.prepare('SELECT * FROM drift_events WHERE id = ?').get('d1') as Parameters<typeof remediateDrift>[1],
      db.prepare('SELECT * FROM repos WHERE id = ?').get('r1') as Parameters<typeof remediateDrift>[2],
      () => {},
    );
    assert.equal(remResult.proven, true, `remediation report: ${(db.prepare('SELECT report, error FROM remediations WHERE drift_id = ?').get('d1') as { report: string | null; error: string | null }).report?.slice(0, 1200) ?? ''}`);
    assert.equal(remResult.status, 'proven');
    assert.equal(remResult.gates, 3);
    const remRow = db.prepare('SELECT report, agent_cmd FROM remediations WHERE drift_id = ?').get('d1') as { report: string; agent_cmd: string };
    assert.match(remRow.agent_cmd, /hosted:byok:openai/);
    assert.doesNotMatch(remRow.agent_cmd, /sk-test-hosted-key/);
    const report = JSON.parse(remRow.report) as { proven: boolean; proof: { gates: Array<{ name: string; passed: boolean }> }; integrity: { preserved: boolean } };
    assert.equal(report.proven, true);
    assert.deepEqual(report.proof.gates.map((g) => `${g.name}:${g.passed}`), ['red:true', 'green:true', 'conformance:true']);
    assert.equal(report.integrity.preserved, true);
    assert.ok((db.prepare('SELECT COUNT(*) AS n FROM ai_usage WHERE user_id = ? AND stage = ?').get('u1', 'remediate') as { n: number }).n >= 1);
  } finally {
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});
