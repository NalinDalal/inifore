import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { remediateDrift } from '../src/backend/pipeline/remediate.ts';
import { openDatabase } from '../src/backend/db.ts';

function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void>): Promise<void> {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) { prev[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  return fn().finally(() => {
    for (const k of Object.keys(vars)) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
  });
}

test('web remediation selects real model path when OPENAI env configured (no silent fake fallback)', async () => {
  await withEnv({ OPENAI_API_KEY: 'test-key', OPENAI_MODEL: 'test-model', OPENAI_BASE_URL: 'http://127.0.0.1:9/v1', DRIFTLOCK_MODEL: undefined, DRIFTLOCK_AGENT_CMD: undefined }, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dl-rem-'));
    const db = openDatabase(join(dir, 'test.db'));
    try {
      const drift = { id: 'dr1', repo_id: 'r1', user_id: 'u1', provider: 'Stripe', event_key: 'k', source_id: 's', kind: 'breaking', category: 'schema', title: 't', summary: 's', endpoint: null, diff_json: '[]', impacts_json: '[]', payload: '{}', status: 'open', created_at: '', updated_at: '' } as any;
      const repo = { id: 'r1', user_id: 'u1', full_name: 'o/r', owner: 'o', name: 'r', source: 'local', local_path: dir, default_branch: 'main', agent_cmd: null, test_cmd: 'npm test', agent_timeout_ms: null, max_rounds: null } as any;
      await assert.rejects(
        () => remediateDrift({ db, config: { agentCmd: null, dataDir: dir, testCmd: 'npm test', agentTimeoutMs: 1000, trustAgentProof: false, proofMode: 'deterministic' } as any }, drift, repo, () => {}),
        (err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          // Must NOT fail with "no remediation agent configured" — that would mean model path wasn't selected.
          assert.doesNotMatch(msg, /no remediation agent configured/);
          // It should fail later (missing/invalid stored drift/investigation), proving it passed config selection.
          assert.match(msg, /stored drift event is malformed|investigation has not run|no impacted/);
          return true;
        },
      );
    } finally {
      db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

test('web remediation fails clearly when neither agent nor model env is configured', async () => {
  await withEnv({ OPENAI_API_KEY: undefined, OPENAI_MODEL: undefined, DRIFTLOCK_MODEL: undefined, DRIFTLOCK_AGENT_CMD: undefined }, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dl-rem-'));
    const db = openDatabase(join(dir, 'test.db'));
    try {
      const drift = { id: 'dr1', repo_id: 'r1', user_id: 'u1', provider: 'Stripe', event_key: 'k', source_id: 's', kind: 'breaking', category: 'schema', title: 't', summary: 's', endpoint: null, diff_json: '[]', impacts_json: '[]', payload: JSON.stringify({ sourceId:'s', sourceKind:'spec', provider:'Stripe', summary:'x', before:{hash:'a'}, after:{url:'u',hash:'b',kind:'spec',fetchedAt:''}, drift:[], citations:[] }), status: 'open', created_at: '', updated_at: '' } as any;
      // need an investigation row for this test to reach config check? actually config check happens after investigation check in code
      const repo = { id: 'r1', user_id: 'u1', full_name: 'o/r', owner: 'o', name: 'r', source: 'local', local_path: dir, default_branch: 'main', agent_cmd: null, test_cmd: 'npm test', agent_timeout_ms: null, max_rounds: null } as any;
      await assert.rejects(
        () => remediateDrift({ db, config: { agentCmd: null, dataDir: dir, testCmd: 'npm test', agentTimeoutMs: 1000, trustAgentProof: false, proofMode: 'deterministic' } as any }, drift, repo, () => {}),
        /no remediation agent configured \(set INIFORE_AGENT_CMD, or OPENAI_API_KEY \+ OPENAI_MODEL/,
      );
    } finally {
      db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
