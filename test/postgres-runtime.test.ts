import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from 'pg';
import { createBackendHandler } from '../be/src/backend/api.ts';
import { loadConfig, type WebConfig } from '../be/src/backend/config.ts';
import { createSession, destroySession, ensureLocalUser, oauthTokenFor, upsertGithubUser, userById } from '../be/src/backend/auth.ts';
import { decryptSecret, encryptSecret, hashToken } from '../be/src/backend/crypto.ts';
import {
  beginInvestigation,
  beginPullRequestCreation,
  beginRemediation,
  completeRemediation,
  deleteRepoSource,
  finishInvestigation,
  getDriftForUser,
  getInvestigationForDrift,
  getInvestigationForDriftForUser,
  getJob,
  getPullRequestByRemediation,
  getPullRequestByIdForUser,
  getPullRequestForDrift,
  getRemediationByIdForUser,
  getRemediationForDrift,
  getRemediationIdForDriftForUser,
  getRepoForUser,
  getRepoRecordById,
  insertRepoSource,
  insertWebhookDelivery,
  installationRowByGithubId,
  listActiveInstallations,
  listRemediationPullRequestsForUser,
  listRepos,
  listRepoSources,
  listRepoSourcesForSync,
  markPullRequestCreated,
  markRepoSyncFailed,
  nowIso,
  openDatabase,
  reconcileStaleRuns,
  recordRepoSyncResult,
  removeRepoForUser,
  removeReposForInstallationGithubId,
  repoById,
  revokeInstallationByGithubId,
  revokeInstallationForUserGithubId,
  setRepoMonitoring,
  setUserAgentCmd,
  uninvestigatedDriftIds,
  updatePullRequestStateByNumberForRepoFullName,
  updatePullRequestStateFromGitHub,
  updateRepoSettings,
  upsertInstallationRow,
  upsertRepoForUser,
  upsertRepoSource,
  userSettings,
  type Database,
} from '../be/src/backend/db.ts';
import {
  claimNextJob,
  completeJob,
  enqueueJob,
  failJob,
  recoverInterruptedJobs,
  reportProgress,
} from '../be/src/backend/jobs.ts';
import {
  apiKeyAuth,
  createApiKey,
  dailyUsage,
  deleteByokCredential,
  getByokCredential,
  getCredentialById,
  getWorkspaceAiSettings,
  listApiKeys,
  listAuditEvents,
  listByokCredentials,
  recordAiUsage,
  recordAudit,
  recordCredentialTest,
  revokeApiKey,
  rotateApiKey,
  saveByokCredential,
  setWorkspaceAiMode,
} from '../be/src/backend/ai/credentials.ts';
import { appendRemediationEvent, listRemediationEvents } from '../be/src/backend/pipeline/events.ts';
import { evidenceBody, kvDelete, kvGet, kvSet, storeEvidence } from '../be/src/backend/pipeline/shared.ts';
import { activeJobFor } from '../be/src/backend/queries.ts';
import type { EvidenceSnapshot } from '../src/observer/types.ts';
import { createTestDatabaseUrl, dropTestDatabase, openTestDatabase } from './helpers/postgres.ts';

const ROOT = join(import.meta.dirname, '..');
const SERVER_SECRET = 'postgres-runtime-test-secret';
const FIXED_TIME = '2026-01-02T03:04:05.000Z';

const EXPECTED_TABLES = [
  'ai_credentials',
  'ai_usage',
  'api_keys',
  'audit_events',
  'drift_events',
  'evidence',
  'installations',
  'investigations',
  'jobs',
  'pull_requests',
  'remediation_events',
  'remediations',
  'repo_kv',
  'repo_sources',
  'repos',
  'sessions',
  'user_settings',
  'users',
  'webhook_events',
  'workspace_ai_settings',
];

function makeConfig(): WebConfig {
  return loadConfig({
    PORT: '0',
    HOST: '127.0.0.1',
    DRIFTLOCK_SECRET: SERVER_SECRET,
    DRIFTLOCK_ALLOW_LOCAL_AUTH: '0',
    DRIFTLOCK_ALLOW_LOCAL_REPOS: '0',
    DRIFTLOCK_AGENT_CMD: undefined,
    DRIFTLOCK_MANAGED_AI_API_KEY: undefined,
    OPENAI_API_KEY: undefined,
  });
}

async function withHttpServer<T>(db: Database, config: WebConfig, fn: (base: string) => Promise<T>): Promise<T> {
  const server = createServer(createBackendHandler({ db, config }));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server did not bind');
  try {
    return await fn(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
}

async function seedUser(db: Database, id: string, login = id): Promise<void> {
  await db.run('INSERT INTO users (id, login, created_at) VALUES ($1, $2, $3)', [id, login, nowIso()]);
}

async function seedRepo(db: Database, userId: string, fullName: string): Promise<string> {
  const slash = fullName.indexOf('/');
  const owner = slash >= 0 ? fullName.slice(0, slash) : 'acme';
  const name = slash >= 0 ? fullName.slice(slash + 1) : fullName;
  const { repoId } = await upsertRepoForUser(db, '/tmp/inifore-pg-test', userId, {
    source: 'local',
    installationId: null,
    owner,
    name,
    fullName,
    workspace: `/tmp/inifore-pg-test/${name}`,
    defaultBranch: 'main',
  });
  return repoId;
}

async function insertRepoRow(db: Database, id: string, userId: string): Promise<void> {
  await db.run(
    `INSERT INTO repos (id, user_id, source, owner, name, full_name, workspace, created_at)
     VALUES ($1, $2, 'local', 'o', $3, $4, $5, $6)`,
    [id, userId, id, `o/${id}`, `/tmp/${id}`, nowIso()],
  );
}

async function insertDrift(
  db: Database,
  input: {
    id: string;
    repoId: string;
    userId: string;
    eventKey?: string;
    payload?: Record<string, unknown>;
    impacts?: unknown[];
    detectedAt?: string;
  },
): Promise<void> {
  const now = nowIso();
  await db.run(
    `INSERT INTO drift_events
       (id, repo_id, user_id, provider, event_key, source_id, source_kind, summary, severity, detected_at, payload, impacts, created_at)
     VALUES ($1, $2, $3, 'Stripe', $4, 'src1', 'spec', 'Stripe: amount_paid changed', 'breaking', $5, $6, $7, $8)`,
    [
      input.id,
      input.repoId,
      input.userId,
      input.eventKey ?? `key-${input.id}`,
      input.detectedAt ?? now,
      JSON.stringify(input.payload ?? { change: 'amount_paid' }),
      JSON.stringify(input.impacts ?? []),
      now,
    ],
  );
}

function evidenceSnapshot(id: string, body: string): EvidenceSnapshot {
  return {
    id,
    sourceId: 'src1',
    provider: 'Stripe',
    sourceKind: 'spec',
    signal: 'spec',
    url: 'https://example.test/spec.json',
    fetchedAt: FIXED_TIME,
    etag: null,
    hash: `${id}-hash`,
    body,
  };
}

async function freePort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  const { port } = address;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

function adminUrlFor(databaseUrl: string): string {
  const parsed = new URL(databaseUrl);
  parsed.pathname = '/postgres';
  return parsed.toString();
}

test('postgres runtime: fresh migrations create the full schema with PostgreSQL types and are idempotent', async () => {
  const url = await createTestDatabaseUrl();
  try {
    const db = await openDatabase(url);
    try {
      const tables = await db.all(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
      );
      assert.deepEqual(tables.map((row) => String(row['table_name'])), EXPECTED_TABLES);

      const columns = await db.all(
        `SELECT table_name, column_name, data_type, character_maximum_length, numeric_precision, numeric_scale
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND (table_name, column_name) IN (
             ('drift_events', 'payload'), ('drift_events', 'impacts'), ('drift_events', 'detected_at'),
             ('jobs', 'payload'), ('jobs', 'result'), ('repos', 'monitoring'), ('repos', 'source'),
             ('ai_usage', 'estimated_cost_usd'), ('installations', 'installation_id'), ('api_keys', 'scopes')
           )`,
      );
      const column = (table: string, name: string): Record<string, unknown> => {
        const found = columns.find((row) => row['table_name'] === table && row['column_name'] === name);
        assert.ok(found, `missing column ${table}.${name}`);
        return found;
      };
      assert.equal(column('drift_events', 'payload')['data_type'], 'jsonb');
      assert.equal(column('drift_events', 'impacts')['data_type'], 'jsonb');
      assert.equal(column('api_keys', 'scopes')['data_type'], 'jsonb');
      assert.equal(column('jobs', 'payload')['data_type'], 'jsonb');
      assert.equal(column('jobs', 'result')['data_type'], 'jsonb');
      assert.equal(column('repos', 'monitoring')['data_type'], 'boolean');
      assert.equal(column('repos', 'source')['data_type'], 'character varying');
      assert.equal(column('repos', 'source')['character_maximum_length'], 16);
      assert.equal(column('drift_events', 'detected_at')['data_type'], 'timestamp with time zone');
      assert.equal(column('installations', 'installation_id')['data_type'], 'integer');
      assert.equal(column('ai_usage', 'estimated_cost_usd')['data_type'], 'numeric');
      assert.equal(column('ai_usage', 'estimated_cost_usd')['numeric_precision'], 14);
      assert.equal(column('ai_usage', 'estimated_cost_usd')['numeric_scale'], 6);

      const indexes = await db.all(
        `SELECT indexname, indexdef FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname IN (
             'users_github_id_unique', 'drift_events_repo_key_unique', 'jobs_active_dedupe_unique',
             'ai_credentials_workspace_unique', 'ai_credentials_repo_unique'
           )
         ORDER BY indexname`,
      );
      const index = (name: string): string => {
        const found = indexes.find((row) => row['indexname'] === name);
        assert.ok(found, `missing index ${name}`);
        return String(found['indexdef']);
      };
      assert.match(index('users_github_id_unique'), /CREATE UNIQUE INDEX/);
      assert.match(index('drift_events_repo_key_unique'), /CREATE UNIQUE INDEX/);
      assert.match(index('jobs_active_dedupe_unique'), /CREATE UNIQUE INDEX/);
      assert.match(index('jobs_active_dedupe_unique'), /WHERE/);
      assert.match(index('ai_credentials_workspace_unique'), /WHERE/);
      assert.match(index('ai_credentials_repo_unique'), /WHERE/);

      const migrations = await db.get('SELECT COUNT(*)::int AS count FROM drizzle.__drizzle_migrations');
      assert.equal(Number(migrations?.['count']), 1);
      await db.run('INSERT INTO users (id, login, name, created_at) VALUES ($1, $2, $3, $4)', [
        'u_migrated',
        'migrated',
        'Migration User',
        nowIso(),
      ]);
    } finally {
      await db.close();
    }

    // Reopening runs the migration runner again; it must be a no-op and keep data.
    const reopened = await openDatabase(url);
    try {
      const user = await reopened.get('SELECT id, login, name FROM users WHERE id = $1', ['u_migrated']);
      assert.equal(user?.['login'], 'migrated');
      assert.equal(user?.['name'], 'Migration User');
      const tables = await reopened.get(
        "SELECT COUNT(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public'",
      );
      assert.equal(Number(tables?.['count']), EXPECTED_TABLES.length);
      const migrations = await reopened.get('SELECT COUNT(*)::int AS count FROM drizzle.__drizzle_migrations');
      assert.equal(Number(migrations?.['count']), 1);
    } finally {
      await reopened.close();
    }
  } finally {
    await dropTestDatabase(url).catch(() => undefined);
  }
});

test('postgres runtime: auth users and sessions persist across pool close and reopen', async () => {
  const url = await createTestDatabaseUrl();
  const config = makeConfig();
  try {
    const db1 = await openDatabase(url);
    const rawToken = 'gho_persisted_oauth_token';
    const encrypted = encryptSecret(SERVER_SECRET, rawToken);
    const user = await upsertGithubUser(
      db1,
      { id: 4242, login: 'octocat', name: 'Octo Cat', email: 'octo@example.com', avatarUrl: null },
      encrypted,
    );
    assert.equal(user.login, 'octocat');
    assert.equal(await oauthTokenFor(db1, user.id), encrypted);
    assert.equal(decryptSecret(SERVER_SECRET, encrypted), rawToken);

    const created = await createSession(db1, user.id);
    assert.equal(created.session.id, hashToken(created.token));
    assert.equal(created.session.id === created.token, false, 'raw session token must not be stored');
    const stored = await db1.get('SELECT * FROM sessions WHERE id = $1', [created.session.id]);
    assert.ok(stored);

    const cookie = `dl_session=${created.token}`;
    const first = await withHttpServer(db1, config, async (base) => {
      const res = await fetch(`${base}/api/v1/auth/me`, { headers: { cookie } });
      return { status: res.status, body: await res.json() as Record<string, unknown> };
    });
    assert.equal(first.status, 200);
    assert.equal(first.body['via'], 'session');
    assert.deepEqual(first.body['user'], {
      id: user.id,
      login: 'octocat',
      name: 'Octo Cat',
      avatarUrl: null,
    });
    const csrf = first.body['csrfToken'];
    assert.equal(typeof csrf, 'string');
    assert.ok(String(csrf).length > 0);
    await db1.close();

    const db2 = await openDatabase(url);
    try {
      const reopened = await userById(db2, user.id);
      assert.equal(reopened?.login, 'octocat');
      const second = await withHttpServer(db2, config, async (base) => {
        const res = await fetch(`${base}/api/v1/auth/me`, { headers: { cookie } });
        return { status: res.status, body: await res.json() as Record<string, unknown> };
      });
      assert.equal(second.status, 200);
      assert.equal(second.body['csrfToken'], csrf);

      await destroySession(db2, created.session.id);
      const afterLogout = await withHttpServer(db2, config, async (base) => {
        const res = await fetch(`${base}/api/v1/auth/me`, { headers: { cookie } });
        return { status: res.status, body: await res.json() as Record<string, unknown> };
      });
      assert.equal(afterLogout.status, 401);

      const updatedToken = encryptSecret(SERVER_SECRET, 'gho_rotated');
      const updated = await upsertGithubUser(
        db2,
        { id: 4242, login: 'octocat', name: 'Renamed', email: 'new@example.com', avatarUrl: 'https://example.test/a.png' },
        updatedToken,
      );
      assert.equal(updated.id, user.id);
      assert.equal(updated.name, 'Renamed');
      assert.equal(await oauthTokenFor(db2, user.id), updatedToken);
    } finally {
      await db2.close();
    }
  } finally {
    await dropTestDatabase(url).catch(() => undefined);
  }
});

test('postgres runtime: users, installations, repos, sources, settings, and KV persist with ownership checks', async () => {
  const db = await openTestDatabase();
  try {
    const localUser = await ensureLocalUser(db);
    assert.equal(localUser.login, 'local-operator');
    assert.equal((await ensureLocalUser(db)).id, localUser.id);
    const userId = localUser.id;
    await seedUser(db, 'u2', 'other');

    const installationId = await upsertInstallationRow(db, userId, {
      id: 501,
      accountLogin: 'acme',
      accountType: 'Organization',
    });
    const active = await listActiveInstallations(db, userId);
    assert.equal(active.length, 1);
    assert.equal(active[0]?.installation_id, 501);
    assert.equal(active[0]?.account_login, 'acme');
    assert.equal((await installationRowByGithubId(db, 501))?.['id'], installationId);

    await revokeInstallationForUserGithubId(db, userId, 501);
    assert.equal((await listActiveInstallations(db, userId)).length, 0);
    assert.equal(await installationRowByGithubId(db, 501), null);
    const revivedInstallationId = await upsertInstallationRow(db, userId, {
      id: 501,
      accountLogin: 'acme-renamed',
      accountType: 'Organization',
    });
    assert.equal(revivedInstallationId, installationId);
    assert.equal((await listActiveInstallations(db, userId))[0]?.account_login, 'acme-renamed');

    const first = await upsertRepoForUser(db, '/tmp/inifore-data', userId, {
      source: 'github',
      installationId,
      owner: 'acme',
      name: 'app',
      fullName: 'acme/app',
      workspace: '',
      defaultBranch: 'main',
    });
    assert.equal(first.existed, false);
    const repo = await getRepoForUser(db, userId, first.repoId);
    assert.ok(repo);
    assert.equal(repo.monitoring, true);
    assert.equal(repo.installation_id, installationId);
    assert.match(repo.workspace, new RegExp(`${first.repoId}$`));
    assert.equal(await getRepoForUser(db, 'u2', first.repoId), null);
    assert.equal((await listRepos(db, 'u2')).length, 0);

    const repeated = await upsertRepoForUser(db, '/tmp/inifore-data', userId, {
      source: 'github',
      installationId,
      owner: 'acme',
      name: 'app',
      fullName: 'acme/app',
      workspace: '',
      defaultBranch: 'main',
    });
    assert.equal(repeated.existed, true);
    assert.equal(repeated.repoId, first.repoId);

    await setRepoMonitoring(db, userId, first.repoId, false);
    assert.equal((await getRepoForUser(db, userId, first.repoId))?.monitoring, false);
    await setRepoMonitoring(db, 'u2', first.repoId, true);
    assert.equal((await getRepoForUser(db, userId, first.repoId))?.monitoring, false);
    await setRepoMonitoring(db, userId, first.repoId, true);
    assert.equal((await getRepoForUser(db, userId, first.repoId))?.monitoring, true);

    await updateRepoSettings(db, userId, first.repoId, {
      test_cmd: 'npm test',
      agent_cmd: 'opencode run',
      agent_provider: 'openai',
      agent_model: 'gpt-4o-mini',
      agent_timeout_ms: 120000,
      max_rounds: 3,
      provider_override: 'Stripe',
    });
    const configured = await repoById(db, first.repoId);
    assert.equal(configured?.test_cmd, 'npm test');
    assert.equal(configured?.agent_cmd, 'opencode run');
    assert.equal(configured?.agent_timeout_ms, 120000);
    assert.equal(configured?.max_rounds, 3);
    assert.equal(configured?.provider_override, 'Stripe');

    await updateRepoSettings(db, 'u2', first.repoId, {
      test_cmd: 'evil',
      agent_cmd: null,
      agent_provider: null,
      agent_model: null,
      agent_timeout_ms: null,
      max_rounds: null,
      provider_override: null,
    });
    assert.equal((await repoById(db, first.repoId))?.test_cmd, 'npm test');

    await recordRepoSyncResult(db, first.repoId, FIXED_TIME, 'ok', null);
    let synced = await repoById(db, first.repoId);
    assert.equal(synced?.last_synced_at, FIXED_TIME);
    assert.equal(synced?.last_sync_status, 'ok');
    assert.equal(synced?.last_sync_error, null);
    await markRepoSyncFailed(db, first.repoId, 'spec fetch failed');
    synced = await repoById(db, first.repoId);
    assert.equal(synced?.last_sync_status, 'error');
    assert.equal(synced?.last_sync_error, 'spec fetch failed');

    assert.deepEqual(await userSettings(db, userId), { agent_cmd: null });
    await setUserAgentCmd(db, userId, 'opencode run');
    assert.equal((await userSettings(db, userId)).agent_cmd, 'opencode run');
    await setUserAgentCmd(db, 'u2', 'other agent');
    assert.equal((await userSettings(db, userId)).agent_cmd, 'opencode run');
    await setUserAgentCmd(db, userId, null);
    assert.equal((await userSettings(db, userId)).agent_cmd, null);

    const url1 = 'https://example.test/spec-v1.json';
    const url2 = 'https://example.test/spec-v2.json';
    assert.equal(
      await insertRepoSource(db, first.repoId, {
        id: 'src1',
        provider: 'Stripe',
        kind: 'spec',
        label: 'one',
        url: url1,
        origin: 'custom',
      }),
      true,
    );
    await upsertRepoSource(db, first.repoId, {
      id: 'src_upsert',
      provider: 'Stripe',
      kind: 'release',
      label: 'two',
      url: url1,
    });
    await upsertRepoSource(db, first.repoId, {
      id: 'src2',
      provider: 'Stripe',
      kind: 'spec',
      label: 'v2',
      url: url2,
    });
    let sources = await listRepoSources(db, first.repoId);
    assert.equal(sources.length, 2);
    const updated = sources.find((source) => source.url === url1);
    assert.equal(updated?.id, 'src1');
    assert.equal(updated?.label, 'two');
    assert.equal(updated?.kind, 'release');
    assert.equal((await listRepoSourcesForSync(db, first.repoId)).length, 2);
    assert.equal(await deleteRepoSource(db, first.repoId, 'src1'), true);
    assert.equal(await deleteRepoSource(db, first.repoId, 'src1'), false);
    sources = await listRepoSources(db, first.repoId);
    assert.deepEqual(sources.map((source) => source.id), ['src2']);

    const second = await seedRepo(db, userId, 'acme/other');
    await kvSet(db, first.repoId, 'discovery-status', '{"providers":["Stripe"]}');
    assert.equal(await kvGet(db, first.repoId, 'discovery-status'), '{"providers":["Stripe"]}');
    assert.equal(await kvGet(db, second, 'discovery-status'), null);
    await kvSet(db, first.repoId, 'discovery-status', '{"providers":["Stripe","GitHub"]}');
    assert.equal(await kvGet(db, first.repoId, 'discovery-status'), '{"providers":["Stripe","GitHub"]}');
    await kvDelete(db, first.repoId, 'discovery-status');
    assert.equal(await kvGet(db, first.repoId, 'discovery-status'), null);

    await removeRepoForUser(db, 'u2', first.repoId);
    assert.ok(await getRepoForUser(db, userId, first.repoId));
    await removeRepoForUser(db, userId, first.repoId);
    assert.equal(await getRepoForUser(db, userId, first.repoId), null);
    assert.equal((await listRepos(db, userId)).some((row) => row.id === first.repoId), false);
    assert.ok((await getRepoRecordById(db, first.repoId))?.removed_at);

    const revivedRepo = await upsertRepoForUser(db, '/tmp/inifore-data', userId, {
      source: 'github',
      installationId,
      owner: 'acme',
      name: 'app',
      fullName: 'acme/app',
      workspace: '',
      defaultBranch: 'main',
    });
    assert.equal(revivedRepo.repoId, first.repoId);
    assert.ok(await getRepoForUser(db, userId, first.repoId));

    assert.equal(await revokeInstallationByGithubId(db, 501), undefined);
    assert.equal((await listActiveInstallations(db, userId)).length, 0);
    await removeReposForInstallationGithubId(db, 501);
    assert.equal(await getRepoForUser(db, userId, first.repoId), null);
  } finally {
    await db.close();
  }
});

test('postgres runtime: pipeline evidence, drift, investigations, remediations, events, and PRs persist', async () => {
  const db = await openTestDatabase();
  try {
    await seedUser(db, 'u1', 'one');
    await seedUser(db, 'u2', 'two');
    const repoId = await seedRepo(db, 'u1', 'acme/app');
    const otherRepoId = await seedRepo(db, 'u2', 'acme/other');

    const snapshots = [evidenceSnapshot('src1#a', '{"openapi":"3.0.0"}'), evidenceSnapshot('src1#b', '{"openapi":"3.0.1"}')];
    await storeEvidence(db, repoId, snapshots);
    await storeEvidence(db, repoId, [snapshots[0]!]);
    const evidenceRows = await db.all('SELECT id, body FROM evidence WHERE repo_id = $1 ORDER BY id', [repoId]);
    assert.equal(evidenceRows.length, 2);
    assert.equal(await evidenceBody(db, repoId, 'src1', 'src1#b-hash'), '{"openapi":"3.0.1"}');
    assert.equal(await evidenceBody(db, otherRepoId, 'src1', 'src1#a-hash'), null);

    await insertDrift(db, { id: 'd1', repoId, userId: 'u1', payload: { change: 'amount_paid', from: 'number', to: 'object' } });
    await insertDrift(db, { id: 'd2', repoId, userId: 'u1', eventKey: 'key-d2' });
    await assert.rejects(() => insertDrift(db, { id: 'd_dup', repoId, userId: 'u1', eventKey: 'key-d1' }), /drift_events_repo_key_unique/);
    const drift = await getDriftForUser(db, 'u1', 'd1');
    assert.equal(drift?.provider, 'Stripe');
    assert.equal(JSON.parse(drift?.payload ?? '{}')['change'], 'amount_paid');
    assert.deepEqual(JSON.parse(drift?.impacts ?? 'null'), []);
    assert.equal(await getDriftForUser(db, 'u2', 'd1'), null);
    assert.deepEqual((await uninvestigatedDriftIds(db, repoId, 'u1')).sort(), ['d1', 'd2']);

    const investigation = await beginInvestigation(db, { driftId: 'd1', repoId, userId: 'u1', startedAt: FIXED_TIME });
    const restarted = await beginInvestigation(db, { driftId: 'd1', repoId, userId: 'u1' });
    assert.equal(restarted.id, investigation.id);
    await finishInvestigation(db, investigation.id, {
      status: 'succeeded',
      classification: 'affected',
      confidence: 'high',
      summary: 'call site reads amount_paid as a number',
      impactedFiles: JSON.stringify(['src/a.ts']),
      decision: JSON.stringify({ classification: 'affected', rationale: 'field used' }),
      packetPath: '/tmp/packet.json',
      logPath: '/tmp/agent.log',
      runMeta: JSON.stringify({ agent: 'test' }),
      verifiedLocations: JSON.stringify(['src/a.ts']),
      error: null,
      finishedAt: FIXED_TIME,
    });
    const storedInvestigation = await getInvestigationForDrift(db, 'd1');
    assert.equal(storedInvestigation?.status, 'succeeded');
    assert.equal(storedInvestigation?.classification, 'affected');
    assert.deepEqual(JSON.parse(storedInvestigation?.impacted_files ?? 'null'), ['src/a.ts']);
    assert.deepEqual(JSON.parse(storedInvestigation?.verified_locations ?? 'null'), ['src/a.ts']);
    assert.equal(await getInvestigationForDriftForUser(db, 'd1', 'u2'), null);
    assert.deepEqual(await uninvestigatedDriftIds(db, repoId, 'u1'), ['d2']);

    const remediation = await beginRemediation(db, {
      driftId: 'd1',
      investigationId: investigation.id,
      repoId,
      userId: 'u1',
      startedAt: FIXED_TIME,
      agentCmd: 'opencode run',
      runMeta: JSON.stringify({ round: 0 }),
    });
    assert.equal(remediation.created, true);
    const repeatedRemediation = await beginRemediation(db, {
      driftId: 'd1',
      investigationId: investigation.id,
      repoId,
      userId: 'u1',
    });
    assert.equal(repeatedRemediation.created, false);
    assert.equal(repeatedRemediation.id, remediation.id);
    await completeRemediation(db, remediation.id, {
      status: 'proven',
      report: JSON.stringify({ proven: true }),
      diff: 'diff --git a/src/a.ts b/src/a.ts',
      changedFiles: JSON.stringify(['src/a.ts']),
      runMeta: JSON.stringify({ rounds: 1 }),
      finishedAt: FIXED_TIME,
    });
    const storedRemediation = await getRemediationForDrift(db, 'd1');
    assert.equal(storedRemediation?.status, 'proven');
    assert.equal(storedRemediation?.agent_cmd, 'opencode run');
    assert.deepEqual(JSON.parse(storedRemediation?.changed_files ?? 'null'), ['src/a.ts']);
    assert.equal((await getRemediationByIdForUser(db, remediation.id, 'u1'))?.id, remediation.id);
    assert.equal(await getRemediationByIdForUser(db, remediation.id, 'u2'), null);
    assert.equal(await getRemediationIdForDriftForUser(db, 'd1', 'u2'), null);

    await appendRemediationEvent(db, {
      remediationId: remediation.id,
      runId: 'run-1',
      seq: 2,
      eventType: 'proof',
      actor: 'proof',
      status: 'proven',
      command: 'echo Bearer abcdefghijklmnop',
      exitCode: 0,
      durationMs: 12,
      filePaths: ['src/a.ts'],
      metadata: { gate: 'green' },
    });
    await appendRemediationEvent(db, {
      remediationId: remediation.id,
      runId: 'run-1',
      seq: 1,
      eventType: 'agent',
      actor: 'agent',
      status: 'running',
      metadata: { round: 1 },
    });
    const events = await listRemediationEvents(db, remediation.id);
    assert.deepEqual(events.map((event) => event['seq']), [1, 2]);
    assert.deepEqual(JSON.parse(String(events[1]?.['metadata'])), { gate: 'green' });
    assert.deepEqual(JSON.parse(String(events[1]?.['file_paths'])), ['src/a.ts']);
    assert.match(String(events[1]?.['command']), /\[redacted\]/);
    assert.equal(events[0]?.['command'], null);

    const prId = await beginPullRequestCreation(db, {
      remediationId: remediation.id,
      repoId,
      userId: 'u1',
      branch: 'inifore/fix-amount-paid',
      title: 'Fix amount_paid object change',
    });
    await markPullRequestCreated(db, prId, {
      url: 'https://github.com/acme/app/pull/7',
      number: 7,
      updatedAt: FIXED_TIME,
    });
    let pr = await getPullRequestForDrift(db, 'd1');
    assert.equal(pr?.status, 'created');
    assert.equal(pr?.number, 7);
    assert.equal(pr?.state, 'open');
    assert.equal((await getPullRequestByRemediation(db, remediation.id))?.id, prId);
    assert.equal(await getPullRequestByIdForUser(db, prId, 'u2'), null);
    assert.equal((await listRemediationPullRequestsForUser(db, 'u1')).length, 1);
    assert.equal((await listRemediationPullRequestsForUser(db, 'u1'))[0]?.driftId, 'd1');
    assert.equal((await listRemediationPullRequestsForUser(db, 'u2')).length, 0);

    await updatePullRequestStateFromGitHub(db, prId, 'merged', 'https://github.com/acme/app/pull/7', FIXED_TIME);
    assert.equal((await getPullRequestForDrift(db, 'd1'))?.state, 'merged');
    await updatePullRequestStateByNumberForRepoFullName(db, 'u1', 'acme/app', 7, 'closed');
    pr = await getPullRequestForDrift(db, 'd1');
    assert.equal(pr?.state, 'closed');

    // Stale running pipeline rows with no active job are reconciled together.
    await insertDrift(db, { id: 'd3', repoId, userId: 'u1', eventKey: 'key-d3' });
    const staleInvestigation = await beginInvestigation(db, { driftId: 'd3', repoId, userId: 'u1' });
    const staleRemediation = await beginRemediation(db, {
      driftId: 'd3',
      investigationId: staleInvestigation.id,
      repoId,
      userId: 'u1',
    });
    const stalePr = await beginPullRequestCreation(db, {
      remediationId: staleRemediation.id,
      repoId,
      userId: 'u1',
      branch: 'inifore/stale',
      title: 'Stale PR',
    });
    const reconciled = await reconcileStaleRuns(db);
    assert.deepEqual(reconciled, { investigations: 1, remediations: 1, pullRequests: 1 });
    assert.equal((await getInvestigationForDrift(db, 'd3'))?.status, 'failed');
    assert.equal((await getRemediationForDrift(db, 'd3'))?.status, 'failed');
    const stalePrRow = await db.get('SELECT status, error FROM pull_requests WHERE id = $1', [stalePr]);
    assert.equal(stalePrRow?.['status'], 'failed');
    assert.match(String(stalePrRow?.['error']), /interrupted/);
  } finally {
    await db.close();
  }
});

test('postgres runtime: job lifecycle, dedupe, atomic claim, concurrency, and crash recovery', async () => {
  const db = await openTestDatabase();
  try {
    await seedUser(db, 'u1', 'one');
    await seedUser(db, 'u2', 'two');

    const investigate = await enqueueJob(db, {
      userId: 'u1',
      type: 'investigate',
      payload: { driftId: 'd1' },
    });
    assert.equal(investigate.existing, false);
    const claimed = await claimNextJob(db);
    assert.equal(claimed?.id, investigate.id);
    assert.equal(claimed?.status, 'running');
    assert.equal(claimed?.attempt, 1);
    assert.deepEqual(JSON.parse(claimed?.payload ?? '{}'), { driftId: 'd1' });
    assert.equal(await claimNextJob(db), null);
    await reportProgress(db, investigate.id, 42, 'reading code');
    let job = await getJob(db, investigate.id);
    assert.equal(job?.progress, 42);
    assert.equal(job?.message, 'reading code');
    assert.equal((await activeJobFor(db, 'u1', 'investigate', 'driftId', 'd1'))?.id, investigate.id);
    assert.equal(await failJob(db, investigate.id, 'agent failed'), 'failed');
    job = await getJob(db, investigate.id);
    assert.equal(job?.status, 'failed');
    assert.equal(job?.error, 'agent failed');

    const sync = await enqueueJob(db, {
      userId: 'u1',
      type: 'sync_repo',
      payload: { repoId: 'r1' },
      dedupeKey: 'sync:r1',
    });
    const duplicate = await enqueueJob(db, {
      userId: 'u1',
      type: 'sync_repo',
      payload: { repoId: 'r1' },
      dedupeKey: 'sync:r1',
    });
    assert.equal(duplicate.existing, true);
    assert.equal(duplicate.id, sync.id);
    assert.equal((await activeJobFor(db, 'u1', 'sync_repo', 'repoId', 'r1'))?.id, sync.id);
    const claimedSync = await claimNextJob(db);
    assert.equal(claimedSync?.id, sync.id);
    assert.equal(claimedSync?.max_attempts, 3);
    assert.equal(await failJob(db, sync.id, 'transient network error'), 'queued');
    assert.equal((await getJob(db, sync.id))?.status, 'queued');
    const retried = await claimNextJob(db);
    assert.equal(retried?.id, sync.id);
    assert.equal(retried?.attempt, 2);
    await completeJob(db, sync.id, { synced: true, changes: 2 });
    job = await getJob(db, sync.id);
    assert.equal(job?.status, 'succeeded');
    assert.equal(job?.progress, 100);
    assert.deepEqual(JSON.parse(job?.result ?? 'null'), { synced: true, changes: 2 });
    assert.equal(await activeJobFor(db, 'u1', 'sync_repo', 'repoId', 'r1'), null);

    const otherUser = await enqueueJob(db, {
      userId: 'u2',
      type: 'sync_repo',
      payload: { repoId: 'r1' },
      dedupeKey: 'sync:r1',
    });
    assert.equal(otherUser.existing, false);
    assert.notEqual(otherUser.id, sync.id);
    assert.equal((await claimNextJob(db))?.id, otherUser.id);
    await completeJob(db, otherUser.id, { synced: true });

    const afterCompletion = await enqueueJob(db, {
      userId: 'u1',
      type: 'sync_repo',
      payload: { repoId: 'r1' },
      dedupeKey: 'sync:r1',
    });
    assert.equal(afterCompletion.existing, false);
    assert.notEqual(afterCompletion.id, sync.id);
    assert.equal((await claimNextJob(db))?.id, afterCompletion.id);
    await completeJob(db, afterCompletion.id, { synced: true });

    const concurrent = await Promise.all(
      Array.from({ length: 6 }, () => enqueueJob(db, {
        userId: 'u1',
        type: 'refresh_pr',
        payload: { repoId: 'r1' },
        dedupeKey: 'refresh:r1',
      })),
    );
    assert.equal(new Set(concurrent.map((entry) => entry.id)).size, 1);
    assert.equal(concurrent.filter((entry) => entry.existing === false).length, 1);
    const activeCount = await db.get(
      "SELECT COUNT(*)::int AS count FROM jobs WHERE user_id = $1 AND dedupe_key = $2 AND status IN ('queued','running')",
      ['u1', 'refresh:r1'],
    );
    assert.equal(Number(activeCount?.['count']), 1);
    const claimedRefresh = await claimNextJob(db);
    assert.equal(claimedRefresh?.id, concurrent[0]?.id);
    await completeJob(db, String(claimedRefresh?.id), { refreshed: true });

    const now = nowIso();
    const old = '2000-01-01T00:00:00.000Z';
    await db.run(
      `INSERT INTO jobs (id, user_id, type, status, progress, message, payload, attempt, max_attempts, dedupe_key, created_at, updated_at, started_at, heartbeat_at)
       VALUES ($1, 'u1', 'sync_repo', 'running', 10, 'stale', '{"repoId":"r2"}', 1, 3, 'stale:sync', $2, $2, $3, $3)`,
      ['job-stale-sync', old, old],
    );
    await db.run(
      `INSERT INTO jobs (id, user_id, type, status, progress, message, payload, attempt, max_attempts, dedupe_key, created_at, updated_at, started_at, heartbeat_at)
       VALUES ($1, 'u1', 'investigate', 'running', 10, 'stale', '{"driftId":"d9"}', 1, 1, 'stale:one', $2, $2, $3, $3)`,
      ['job-stale-one', old, old],
    );
    await db.run(
      `INSERT INTO jobs (id, user_id, type, status, progress, message, payload, attempt, max_attempts, dedupe_key, created_at, updated_at, started_at, heartbeat_at)
       VALUES ($1, 'u1', 'sync_repo', 'running', 10, 'fresh', '{"repoId":"r3"}', 1, 3, 'fresh:sync', $2, $2, $3, $3)`,
      ['job-fresh-sync', now, now],
    );
    const recovered = await recoverInterruptedJobs(db, 60_000);
    assert.equal(recovered, 2);
    assert.equal((await getJob(db, 'job-stale-sync'))?.status, 'queued');
    assert.equal((await getJob(db, 'job-stale-one'))?.status, 'failed');
    assert.equal((await getJob(db, 'job-fresh-sync'))?.status, 'running');
  } finally {
    await db.close();
  }
});

test('postgres runtime: AI credentials, workspace settings, usage, API keys, audit, and webhook dedupe', async () => {
  const db = await openTestDatabase();
  try {
    await seedUser(db, 'u1', 'one');
    await seedUser(db, 'u2', 'two');
    const repoId = await seedRepo(db, 'u1', 'acme/app');

    const workspaceCredential = await saveByokCredential(db, {
      userId: 'u1',
      repoId: null,
      provider: 'openai',
      model: 'gpt-4o-mini',
      apiKey: 'sk-workspace-secret',
      baseUrl: null,
      secret: SERVER_SECRET,
    });
    assert.equal(workspaceCredential.apiKey, 'sk-workspace-secret');
    const rawCredential = await db.get('SELECT api_key FROM ai_credentials WHERE id = $1', [workspaceCredential.id]);
    const storedCiphertext = String(rawCredential?.['api_key']);
    assert.equal(storedCiphertext.includes('sk-workspace-secret'), false);
    assert.match(storedCiphertext, /^v1\./);
    assert.equal(decryptSecret(SERVER_SECRET, storedCiphertext), 'sk-workspace-secret');

    const repoCredential = await saveByokCredential(db, {
      userId: 'u1',
      repoId,
      provider: 'anthropic',
      model: 'claude-3-5-haiku-latest',
      apiKey: 'sk-ant-repo-secret',
      baseUrl: null,
      secret: SERVER_SECRET,
    });
    assert.equal((await getCredentialById(db, SERVER_SECRET, 'u1', repoCredential.id))?.apiKey, 'sk-ant-repo-secret');
    assert.equal((await getByokCredential(db, SERVER_SECRET, 'u1', repoId))?.id, repoCredential.id);
    assert.equal((await getByokCredential(db, SERVER_SECRET, 'u1', null))?.id, workspaceCredential.id);
    assert.equal(await getByokCredential(db, SERVER_SECRET, 'u2', null), null);

    const rotated = await saveByokCredential(db, {
      userId: 'u1',
      repoId: null,
      provider: 'openai',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-workspace-rotated',
      baseUrl: null,
      secret: SERVER_SECRET,
    });
    assert.equal(rotated.id, workspaceCredential.id);
    assert.equal(rotated.model, 'gpt-4.1-mini');
    assert.equal(rotated.apiKey, 'sk-workspace-rotated');
    const workspaceRows = await db.all('SELECT id FROM ai_credentials WHERE user_id = $1 AND repo_id IS NULL', ['u1']);
    assert.equal(workspaceRows.length, 1);
    await assert.rejects(
      () => db.run(
        `INSERT INTO ai_credentials (id, user_id, repo_id, provider, model, api_key, created_at, updated_at)
         VALUES ($1, 'u1', NULL, 'openai', 'gpt', 'v1.x', $2, $3)`,
        ['aic_duplicate', nowIso(), nowIso()],
      ),
      /ai_credentials_workspace_unique/,
    );

    await recordCredentialTest(db, 'u1', rotated.id, false);
    assert.equal((await getCredentialById(db, SERVER_SECRET, 'u1', rotated.id))?.lastTestStatus, 'failed');
    await recordCredentialTest(db, 'u1', rotated.id, true);
    const tested = await getCredentialById(db, SERVER_SECRET, 'u1', rotated.id);
    assert.equal(tested?.lastTestStatus, 'ok');
    assert.ok(tested?.lastTestedAt);
    const listedCredentials = await listByokCredentials(db, 'u1');
    assert.equal(listedCredentials.length, 2);
    assert.equal(listedCredentials.some((entry) => 'apiKey' in entry), false);
    assert.equal(await deleteByokCredential(db, 'u2', repoCredential.id), false);
    assert.equal(await deleteByokCredential(db, 'u1', repoCredential.id), true);
    assert.equal((await getByokCredential(db, SERVER_SECRET, 'u1', repoId))?.id, workspaceCredential.id);

    assert.deepEqual(await getWorkspaceAiSettings(db, 'u1'), { mode: null, managedModel: null });
    await setWorkspaceAiMode(db, 'u1', 'byok', null);
    assert.deepEqual(await getWorkspaceAiSettings(db, 'u1'), { mode: 'byok', managedModel: null });
    await setWorkspaceAiMode(db, 'u1', 'managed', 'gpt-4.1-mini');
    assert.deepEqual(await getWorkspaceAiSettings(db, 'u1'), { mode: 'managed', managedModel: 'gpt-4.1-mini' });
    assert.deepEqual(await getWorkspaceAiSettings(db, 'u2'), { mode: null, managedModel: null });

    await recordAiUsage(db, {
      userId: 'u1',
      repoId,
      driftId: 'd1',
      stage: 'investigate',
      mode: 'byok',
      provider: 'openai',
      model: 'gpt-4o-mini',
      usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
      costUsd: 0.123456,
      status: 'ok',
    });
    await recordAiUsage(db, {
      userId: 'u1',
      repoId,
      driftId: 'd1',
      stage: 'remediate',
      mode: 'byok',
      provider: 'openai',
      model: 'gpt-4o-mini',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      costUsd: 0.18,
      status: 'failed',
      errorCode: 'rate_limit',
    });
    await recordAiUsage(db, {
      userId: 'u1',
      repoId: null,
      driftId: null,
      stage: 'test',
      mode: 'byok',
      provider: 'openai',
      model: 'gpt-4o-mini',
      usage: { inputTokens: 1000, outputTokens: 1000, totalTokens: 2000 },
      costUsd: 5,
      status: 'ok',
    });
    const usageRow = await db.get(
      'SELECT input_tokens, output_tokens, total_tokens, estimated_cost_usd FROM ai_usage WHERE stage = $1 AND user_id = $2',
      ['investigate', 'u1'],
    );
    assert.equal(usageRow?.['input_tokens'], 100);
    assert.equal(usageRow?.['output_tokens'], 50);
    assert.equal(usageRow?.['total_tokens'], 150);
    assert.equal(typeof usageRow?.['estimated_cost_usd'], 'string');
    assert.equal(usageRow?.['estimated_cost_usd'], '0.123456');
    const daily = await dailyUsage(db, 'u1');
    assert.equal(daily.runs, 2);
    assert.equal(daily.tokens, 165);
    assert.equal(daily.cost, 0.303456);
    assert.equal(daily.estimatedCostUsd, 0.303456);
    assert.equal(daily.failures, 1);

    const readKey = await createApiKey(db, { userId: 'u1', name: 'ci read', scopes: ['read'] });
    assert.match(readKey.rawKey, /^dl_live_/);
    const rawKeyRow = await db.get('SELECT key_hash, scopes FROM api_keys WHERE id = $1', [readKey.id]);
    assert.equal(rawKeyRow?.['key_hash'], hashToken(readKey.rawKey));
    assert.equal(typeof rawKeyRow?.['scopes'], 'string');
    assert.deepEqual(JSON.parse(String(rawKeyRow?.['scopes'])), ['read']);
    assert.equal(await db.get('SELECT 1 AS found FROM api_keys WHERE key_hash = $1', [readKey.rawKey]), null);
    const listedKeys = await listApiKeys(db, 'u1');
    assert.equal(listedKeys.length, 1);
    assert.equal('keyHash' in listedKeys[0]!, false);
    const auth = await apiKeyAuth(db, readKey.rawKey, 'read');
    assert.equal(auth?.userId, 'u1');
    assert.equal(auth?.keyId, readKey.id);
    assert.deepEqual(auth?.scopes, ['read']);
    assert.equal(await apiKeyAuth(db, readKey.rawKey, 'write'), null);
    assert.ok((await listApiKeys(db, 'u1'))[0]?.lastUsedAt);
    const writeKey = await createApiKey(db, { userId: 'u1', name: 'ci write', scopes: ['write', 'read', 'read', 'bogus'] });
    assert.deepEqual(writeKey.scopes, ['write', 'read']);
    assert.equal((await apiKeyAuth(db, writeKey.rawKey, 'write'))?.userId, 'u1');
    assert.equal((await apiKeyAuth(db, writeKey.rawKey, 'read'))?.userId, 'u1');
    assert.equal(await apiKeyAuth(db, null, 'read'), null);

    const rotatedKey = await rotateApiKey(db, 'u1', readKey.id);
    assert.ok(rotatedKey);
    assert.notEqual(rotatedKey.rawKey, readKey.rawKey);
    assert.equal(await apiKeyAuth(db, readKey.rawKey, 'read'), null);
    assert.equal((await apiKeyAuth(db, rotatedKey.rawKey, 'read'))?.keyId, readKey.id);
    assert.equal(await revokeApiKey(db, 'u2', readKey.id), false);
    assert.equal(await revokeApiKey(db, 'u1', readKey.id), true);
    assert.equal(await revokeApiKey(db, 'u1', readKey.id), false);
    assert.equal(await apiKeyAuth(db, rotatedKey.rawKey, 'read'), null);
    const expired = await createApiKey(db, {
      userId: 'u1',
      name: 'expired',
      scopes: ['read'],
      expiresAt: '2000-01-01T00:00:00.000Z',
    });
    assert.equal(await apiKeyAuth(db, expired.rawKey, 'read'), null);
    assert.equal((await listApiKeys(db, 'u2')).length, 0);

    await recordAudit(db, {
      userId: 'u1',
      actor: 'user',
      action: 'api_key.create',
      targetType: 'api_key',
      targetId: readKey.id,
      metadata: { token: 'ghp_shouldnotleak', note: 'sk_live_ABCDEFGHIJKLMNOP' },
    });
    const audit = await listAuditEvents(db, 'u1');
    assert.equal(audit.length, 1);
    assert.equal(audit[0]?.['action'], 'api_key.create');
    assert.equal(audit[0]?.['target_id'], readKey.id);
    const metadata = JSON.parse(String(audit[0]?.['metadata']));
    assert.deepEqual(metadata, { token: '[REDACTED]', note: '[REDACTED]' });
    assert.equal((await listAuditEvents(db, 'u2')).length, 0);

    assert.equal(await insertWebhookDelivery(db, { delivery: 'delivery-1', event: 'installation', action: 'created' }), true);
    assert.equal(await insertWebhookDelivery(db, { delivery: 'delivery-1', event: 'installation', action: 'deleted' }), false);
    const storedDelivery = await db.get('SELECT event, action FROM webhook_events WHERE delivery = $1', ['delivery-1']);
    assert.equal(storedDelivery?.['event'], 'installation');
    assert.equal(storedDelivery?.['action'], 'created');
    const concurrentDeliveries = await Promise.all(
      Array.from({ length: 4 }, () => insertWebhookDelivery(db, { delivery: 'delivery-concurrent', event: 'push', action: null })),
    );
    assert.equal(concurrentDeliveries.filter(Boolean).length, 1);
    const deliveryCount = await db.get('SELECT COUNT(*)::int AS count FROM webhook_events');
    assert.equal(Number(deliveryCount?.['count']), 2);
  } finally {
    await db.close();
  }
});

test('postgres runtime: JSONB, boolean, numeric, and timestamptz values round-trip correctly', async () => {
  const db = await openTestDatabase();
  try {
    await seedUser(db, 'u1', 'one');
    const repoId = await seedRepo(db, 'u1', 'acme/app');
    await kvSet(db, repoId, 'raw', 'not-json');
    await insertDrift(db, {
      id: 'd_types',
      repoId,
      userId: 'u1',
      payload: { nested: { field: 'amount_paid' }, list: [1, 2, 3], flag: true },
      impacts: [{ event: 'changed', confidence: 'exact' }],
      detectedAt: FIXED_TIME,
    });
    await recordAiUsage(db, {
      userId: 'u1',
      repoId,
      driftId: 'd_types',
      stage: 'investigate',
      mode: 'managed',
      provider: 'openai',
      model: 'gpt-4o-mini',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      costUsd: 12.345678,
      status: 'ok',
    });
    const investigation = await beginInvestigation(db, { driftId: 'd_types', repoId, userId: 'u1' });

    const repoRow = await db.get('SELECT monitoring, created_at, last_synced_at FROM repos WHERE id = $1', [repoId]);
    assert.equal(repoRow?.['monitoring'], true);
    assert.equal(typeof repoRow?.['monitoring'], 'boolean');
    assert.equal(typeof repoRow?.['created_at'], 'string');
    assert.match(String(repoRow?.['created_at']), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.equal(repoRow?.['last_synced_at'], null);
    await setRepoMonitoring(db, 'u1', repoId, false);
    const unmonitored = await db.get('SELECT monitoring FROM repos WHERE id = $1', [repoId]);
    assert.equal(unmonitored?.['monitoring'], false);

    const driftRow = await db.get('SELECT payload, impacts, detected_at, payload->> $2 AS kind FROM drift_events WHERE id = $1', [
      'd_types',
      'nested',
    ]);
    assert.equal(typeof driftRow?.['payload'], 'string');
    assert.deepEqual(JSON.parse(String(driftRow?.['payload'])), {
      nested: { field: 'amount_paid' },
      list: [1, 2, 3],
      flag: true,
    });
    assert.equal(typeof driftRow?.['impacts'], 'string');
    assert.deepEqual(JSON.parse(String(driftRow?.['impacts'])), [{ event: 'changed', confidence: 'exact' }]);
    assert.equal(driftRow?.['detected_at'], FIXED_TIME);
    assert.deepEqual(JSON.parse(String(driftRow?.['kind'])), { field: 'amount_paid' });

    const usage = await db.get('SELECT estimated_cost_usd FROM ai_usage WHERE user_id = $1', ['u1']);
    assert.equal(typeof usage?.['estimated_cost_usd'], 'string');
    assert.equal(usage?.['estimated_cost_usd'], '12.345678');

    const investigationRow = await db.get(
      'SELECT impacted_files, verified_locations, created_at FROM investigations WHERE id = $1',
      [investigation.id],
    );
    assert.deepEqual(JSON.parse(String(investigationRow?.['impacted_files'])), []);
    assert.deepEqual(JSON.parse(String(investigationRow?.['verified_locations'])), []);
    assert.equal(typeof investigationRow?.['created_at'], 'string');
    assert.equal(String(investigationRow?.['created_at']).endsWith('Z'), true);
  } finally {
    await db.close();
  }
});

test('postgres runtime: transactions roll back, nested savepoints isolate failures, and audit stays atomic', async () => {
  const db = await openTestDatabase();
  try {
    await seedUser(db, 'u1', 'one');

    await assert.rejects(
      () => db.transaction(async (tx) => {
        await insertRepoRow(tx, 'r_rolled_back', 'u1');
        await tx.run("INSERT INTO user_settings (user_id, agent_cmd, updated_at) VALUES ('u1', 'temp', $1)", [nowIso()]);
        throw new Error('boom');
      }),
      /boom/,
    );
    assert.equal(await db.get('SELECT 1 AS found FROM repos WHERE id = $1', ['r_rolled_back']), null);
    assert.equal(await db.get('SELECT 1 AS found FROM user_settings WHERE user_id = $1', ['u1']), null);

    const committed = await db.transaction(async (tx) => {
      await insertRepoRow(tx, 'r_committed', 'u1');
      await kvSet(tx, 'r_committed', 'key', 'value');
      return 'committed-value';
    });
    assert.equal(committed, 'committed-value');
    assert.ok(await db.get('SELECT 1 AS found FROM repos WHERE id = $1', ['r_committed']));
    assert.equal(await kvGet(db, 'r_committed', 'key'), 'value');

    await db.transaction(async (tx) => {
      await seedUser(tx, 'u_outer', 'outer');
      await assert.rejects(
        () => tx.transaction(async (nested) => {
          await insertRepoRow(nested, 'r_inner', 'u_outer');
          throw new Error('inner boom');
        }),
        /inner boom/,
      );
      let duplicateFailed = false;
      try {
        await tx.transaction(async (nested) => {
          await seedUser(nested, 'u_duplicate', 'outer');
        });
      } catch {
        duplicateFailed = true;
      }
      assert.equal(duplicateFailed, true);
      await insertRepoRow(tx, 'r_after_savepoint', 'u_outer');
    });
    assert.ok(await db.get('SELECT 1 AS found FROM users WHERE id = $1', ['u_outer']));
    assert.ok(await db.get('SELECT 1 AS found FROM repos WHERE id = $1', ['r_after_savepoint']));
    assert.equal(await db.get('SELECT 1 AS found FROM repos WHERE id = $1', ['r_inner']), null);
    assert.equal(await db.get('SELECT 1 AS found FROM users WHERE id = $1', ['u_duplicate']), null);

    await assert.rejects(
      () => db.transaction(async (tx) => {
        await setWorkspaceAiMode(tx, 'u1', 'byok', null);
        await recordAudit(tx, {
          userId: 'u1',
          actor: 'user',
          action: 'workspace.ai_mode.update',
          targetType: 'workspace',
        });
        throw new Error('audit abort');
      }),
      /audit abort/,
    );
    assert.deepEqual(await getWorkspaceAiSettings(db, 'u1'), { mode: null, managedModel: null });
    assert.equal((await listAuditEvents(db, 'u1')).length, 0);
  } finally {
    await db.close();
  }
});

test('postgres runtime: /api/v1/healthz returns 200 while PostgreSQL is ready and 503 after pool shutdown', async () => {
  const url = await createTestDatabaseUrl();
  const db = await openDatabase(url);
  const config = makeConfig();
  try {
    await withHttpServer(db, config, async (base) => {
      const ready = await fetch(`${base}/api/v1/healthz`, { headers: { connection: 'close' } });
      assert.equal(ready.status, 200);
      const readyBody = await ready.json() as Record<string, unknown>;
      assert.equal(readyBody['ok'], true);
      assert.equal(readyBody['service'], 'inifore-backend');
      assert.equal(readyBody['database'], 'ok');

      const legacyReady = await fetch(`${base}/healthz`, { headers: { connection: 'close' } });
      assert.equal(legacyReady.status, 200);
      const legacyBody = await legacyReady.json() as Record<string, unknown>;
      assert.equal(legacyBody['ok'], true);
      assert.equal(legacyBody['database'], 'ok');

      await db.close();

      const unavailable = await fetch(`${base}/api/v1/healthz`, { headers: { connection: 'close' } });
      assert.equal(unavailable.status, 503);
      const unavailableBody = await unavailable.json() as Record<string, unknown>;
      assert.equal(unavailableBody['ok'], false);
      assert.equal(unavailableBody['database'], 'unavailable');
      assert.equal(unavailableBody['error'], 'database unavailable');

      const legacyUnavailable = await fetch(`${base}/healthz`, { headers: { connection: 'close' } });
      assert.equal(legacyUnavailable.status, 503);
      const legacyUnavailableBody = await legacyUnavailable.json() as Record<string, unknown>;
      assert.equal(legacyUnavailableBody['ok'], false);
      assert.equal(legacyUnavailableBody['database'], 'unavailable');
      assert.equal(legacyUnavailableBody['error'], 'database unavailable');
    });
  } finally {
    await db.close().catch(() => undefined);
    await dropTestDatabase(url).catch(() => undefined);
  }
});

test('postgres runtime: openDatabase and backend startup fail fast when PostgreSQL is unreachable', { timeout: 30_000 }, async () => {
  const closedPort = await freePort();
  const unreachable = `postgres://inifore:inifore@127.0.0.1:${closedPort}/inifore`;
  await assert.rejects(() => openDatabase(''), /DATABASE_URL is required/);
  await assert.rejects(() => openDatabase(unreachable));

  const port = await freePort();
  const env = {
    ...process.env,
    DATABASE_URL: unreachable,
    PORT: String(port),
    HOST: '127.0.0.1',
    INIFORE_SECRET: SERVER_SECRET,
    DRIFTLOCK_SECRET: SERVER_SECRET,
    DRIFTLOCK_AGENT_CMD: '',
    INIFORE_AGENT_CMD: '',
  };
  const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['be/src/backend/main.ts'], {
      cwd: ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('backend did not fail fast when PostgreSQL was unreachable'));
    }, 15_000);
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /\[inifore-backend\] failed to start:/);
  assert.equal(result.stdout.includes('listening'), false);
});

test('postgres runtime: closing the pool removes every backend connection and rejects later probes', async () => {
  const url = await createTestDatabaseUrl();
  const db = await openDatabase(url);
  let closed = false;
  try {
    const before = await db.get(
      "SELECT COUNT(*)::int AS count FROM pg_stat_activity WHERE datname = current_database() AND application_name = $1",
      ['inifore-backend'],
    );
    assert.ok(Number(before?.['count']) >= 1, 'expected at least one backend pool connection');

    await db.close();
    closed = true;
    await assert.rejects(() => db.ping());

    const databaseName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
    const admin = new Client({ connectionString: adminUrlFor(url) });
    await admin.connect();
    try {
      const after = await admin.query(
        'SELECT COUNT(*)::int AS count FROM pg_stat_activity WHERE datname = $1 AND application_name = $2',
        [databaseName, 'inifore-backend'],
      );
      assert.equal(Number(after.rows[0]?.['count']), 0);
    } finally {
      await admin.end();
    }
  } finally {
    if (!closed) await db.close().catch(() => undefined);
    await dropTestDatabase(url).catch(() => undefined);
  }
});
