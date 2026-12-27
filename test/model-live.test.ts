import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';
import { OpenAIModelAdapter } from '../src/agent/model/openai.ts';
import { runFix } from '../src/agent/fixRun.ts';
import { parseObserveArgs } from '../src/observer/args.ts';
import { httpFetcher } from '../src/observer/fetchSource.ts';

const root = resolve(import.meta.dirname, '..');
const enabled = process.env['DRIFTLOCK_LIVE_LLM_TEST'] === '1';

test('opt-in real LLM remediation test (DRIFTLOCK_LIVE_LLM_TEST=1)', { skip: !enabled }, async () => {
  assert.ok(process.env['OPENAI_API_KEY'], 'OPENAI_API_KEY required for live test');
  const tmp = mkdtempSync(join(tmpdir(), 'inifore-live-llm-'));
  const repo = join(tmp, 'repo');
  const specs = join(tmp, 'specs');
  cpSync(join(root, 'examples/stripe-demo/repo'), repo, { recursive: true });
  cpSync(join(root, 'examples/stripe-demo/specs'), specs, { recursive: true });
  const oldSpec = readFileSync(join(specs, 'old.json'), 'utf8');
  const newSpec = readFileSync(join(specs, 'new.json'), 'utf8');
  const sh = (c: string, a: string[], wd = repo) => {
    const r = spawnSync(c, a, { cwd: wd, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`${c} ${a.join(' ')}: ${r.stdout}${r.stderr}`);
  };
  sh('git', ['init']);
  sh('git', ['add', '.']);
  sh('git', ['-c', 'user.email=l@l.local', '-c', 'user.name=l', 'commit', '-m', 'init']);
  writeFileSync(join(tmp, 'spec.json'), oldSpec, 'utf8');
  const port = 10000 + Math.floor(Math.random() * 20000);
  writeFileSync(join(tmp, 'serve.mjs'), "import { createServer } from 'node:http';\nimport { readFileSync } from 'node:fs';\nconst s = createServer((_, res) => { res.setHeader('content-type','application/json'); res.end(readFileSync(process.argv[2])); }); s.listen(" + port + ",'127.0.0.1'); process.on('SIGTERM', ()=>s.close(()=>process.exit(0)));\n");
  const server = spawn(process.execPath, [join(tmp, 'serve.mjs'), join(tmp, 'spec.json')], { stdio: 'ignore' });
  try {
    await new Promise((r) => setTimeout(r, 300));
    const driftlockDir = join(repo, '.driftlock');
    mkdirSync(driftlockDir, { recursive: true });
    const watch = 'http://127.0.0.1:' + port + '/spec.json';
    sh(process.execPath, ['--experimental-strip-types', 'src/cli.ts', repo, '--out', driftlockDir], root);
    sh(process.execPath, ['--experimental-strip-types', 'src/contract.ts', repo, '--out', driftlockDir], root);
    sh(process.execPath, ['--experimental-strip-types', 'src/observe.ts', repo, '--watch=' + watch, '--watch-only', '--baseline', join(driftlockDir, 'baseline.json'), '--update'], root);
    writeFileSync(join(tmp, 'spec.json'), newSpec, 'utf8');
    spawnSync(process.execPath, ['--experimental-strip-types', 'src/observe.ts', repo, '--watch=' + watch, '--watch-only', '--baseline', join(driftlockDir, 'baseline.json'), '--out', driftlockDir], { cwd: root, encoding: 'utf8' });
    const base = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
    const res = await runFix({
      ...parseObserveArgs([repo, '--watch=' + watch, '--watch-only', '--baseline', join(driftlockDir, 'baseline.json'), '--out', driftlockDir]),
      agent: null,
      base,
      test: 'node --test test/invoice.test.mjs',
      maxRounds: 2,
      allowDirty: true,
      prepareOnly: false,
      model: { adapter: new OpenAIModelAdapter(), model: process.env['DRIFTLOCK_MODEL'] ?? 'gpt-4o-mini' },
    }, httpFetcher);
    assert.equal(res.report?.proven, true, JSON.stringify(res.report));
  } finally {
    server.kill('SIGTERM');
  }
});
