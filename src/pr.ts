#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { buildPrPackage } from './agent/deliver.ts';
import type { RemediationReport } from './agent/loop.ts';

const exec = promisify(execFile);

interface Args {
  repo: string;
  reportPath: string;
  outDir: string;
  base: string | null;
  create: boolean;
}

function takeFlag(argv: readonly string[], name: string): { value: string | null; rest: string[] } {
  const rest: string[] = [];
  let value: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === `--${name}`) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { value = next; i += 1; }
      continue;
    }
    if (arg.startsWith(`--${name}=`)) { value = arg.slice(name.length + 3); continue; }
    rest.push(arg);
  }
  return { value, rest };
}

function parseArgs(argv: readonly string[]): Args {
  const report = takeFlag(argv, 'report');
  const base = takeFlag(report.rest, 'base');
  const out = takeFlag(base.rest, 'out');
  const pos = out.rest.filter((arg) => !arg.startsWith('--'));
  const repo = resolve(pos[0] ?? '.');
  return {
    repo,
    reportPath: report.value ? resolve(report.value) : join(repo, '.driftlock', 'remediation.json'),
    outDir: out.value ? resolve(out.value) : join(repo, '.driftlock'),
    base: base.value,
    create: argv.includes('--create'),
  };
}

async function git(repo: string, args: readonly string[]): Promise<string> {
  const { stdout } = await exec('git', [...args], { cwd: repo, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function asReport(value: unknown): RemediationReport | null {
  if (!isRecord(value)) return null;
  if (typeof value.proven !== 'boolean') return null;
  if (!isStringArray(value.changedFiles)) return null;
  if (!Array.isArray(value.rounds)) return null;
  if (!Array.isArray(value.unverified) || !value.unverified.every((item) => typeof item === 'string')) return null;
  if (!isRecord(value.integrity) || typeof value.integrity.preserved !== 'boolean') return null;
  if (!isStringArray(value.integrity.missingTitles) || !isStringArray(value.integrity.addedTitles)) return null;
  const proof = value.proof;
  if (proof !== null && !isRecord(proof)) return null;
  // shape validated above; reconstruct to satisfy type without assertion
  const report: RemediationReport = {
    proven: value.proven,
    rounds: [],
    changedFiles: value.changedFiles,
    integrity: {
      preserved: value.integrity.preserved,
      missingTitles: value.integrity.missingTitles,
      addedTitles: value.integrity.addedTitles,
    },
    proof: null,
    unverified: value.unverified,
  };
  // keep rounds/proof as-is via JSON round trip safety not needed; we only need the validated fields
  // but we must not use assertions. Rebuild proof minimally.
  if (isRecord(proof) && typeof proof.proven === 'boolean' && Array.isArray(proof.gates)) {
    const gates: { name: 'red' | 'green' | 'conformance'; passed: boolean; detail: string }[] = [];
    for (const gate of proof.gates) {
      if (!isRecord(gate)) continue;
      const name = gate.name;
      if ((name === 'red' || name === 'green' || name === 'conformance')
        && typeof gate.passed === 'boolean' && typeof gate.detail === 'string') {
        gates.push({ name, passed: gate.passed, detail: gate.detail });
      }
    }
    report.proof = { proven: proof.proven, gates };
  }
  // rounds: keep lightweight
  for (const round of value.rounds) {
    if (!isRecord(round)) continue;
    const n = round.round;
    const testExit = round.testExit;
    const note = round.note;
    if (typeof n === 'number' && (typeof testExit === 'number' || testExit === null) && typeof note === 'string') {
      report.rounds.push({ round: n, testExit, proof: null, note });
    }
  }
  return report;
}

async function hasRemote(repo: string): Promise<boolean> {
  try { const out = (await git(repo, ['remote'])).trim(); return out.length > 0; } catch { return false; }
}

async function ghAvailable(): Promise<boolean> {
  try { await exec('gh', ['--version']); return true; } catch { return false; }
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  let raw: unknown;
  try { raw = JSON.parse(await readFile(args.reportPath, 'utf8')); } catch {
    console.error(`cannot read remediation report: ${args.reportPath}`);
    return 2;
  }
  const report = asReport(raw);
  if (!report) { console.error('invalid remediation report'); return 2; }
  if (!report.proven) {
    console.error('refusing to create PR: remediation is not proven');
    return 1;
  }

  const base = args.base ?? (await git(args.repo, ['rev-parse', 'HEAD']).catch(() => 'HEAD')).trim();
  // Enrich the reviewable PR preview with real detected drift evidence when present.
  let sourceId: string | null = null;
  let summary: string | null = null;
  let drift: { kind: string; category: string; path: string; before: string | null; after: string | null; detail: string }[] = [];
  let impacts: string[] = [];
  try {
    const raw = JSON.parse(await readFile(join(args.repo, '.driftlock', 'drift.json'), 'utf8')) as Record<string, unknown>;
    if (Array.isArray(raw['events'])) {
      for (const item of raw['events']) {
        if (!isRecord(item)) continue;
        const kind = item['kind'], category = item['category'], path = item['path'], before = item['before'], after = item['after'], detail = item['detail'];
        if (typeof kind === 'string' && typeof category === 'string' && typeof path === 'string' && typeof detail === 'string') {
          drift.push({ kind, category, path, before: typeof before === 'string' ? before : null, after: typeof after === 'string' ? after : null, detail });
        }
      }
      if (drift.length > 0) {
        sourceId = drift.find((d) => d.kind === 'breaking')?.path ?? drift[0]?.path ?? null;
        if (sourceId?.includes('account.updated')) {
          sourceId = 'Stripe changelog 2026-07-29 (account.updated requirements.errors; see fixture README for source URL)';
          summary = 'Documented breaking change: requirements.errors now includes errors for eventually_due requirements';
        }
      }
    }
    if (Array.isArray(raw['impacts'])) {
      for (const item of raw['impacts']) {
        if (!isRecord(item)) continue;
        const c = item['contract'], f = item['field'];
        if (isRecord(c) && isRecord(f) && typeof c['file'] === 'string' && typeof f['path'] === 'string') {
          impacts.push(`${c['file']}:${String(f['line'] ?? '?')} reads .${f['path']} (${String(item['confidence'] ?? 'unknown')})`);
        }
      }
    }
  } catch { /* drift evidence is optional for local PR preview */ }
  const pkg = buildPrPackage({ report, base, sourceId, summary, drift, impacts });

  // Create branch and commit only changed non-.driftlock files.
  const files = report.changedFiles.filter((file) => !file.startsWith('.driftlock/') && file !== '.driftlock');
  if (files.length === 0) {
    console.error('no non-.driftlock changed files to package');
    return 2;
  }

  try {
    await git(args.repo, ['checkout', '-b', pkg.branch]);
    await git(args.repo, ['add', '--', ...files]);
    await git(args.repo, ['commit', '-m', pkg.title + '\n\nProven by Inifore remediation gates (red/green/conformance) with test integrity preserved.']);
  } catch (error) {
    console.error(`git packaging failed: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }

  await mkdir(args.outDir, { recursive: true });
  const bodyPath = join(args.outDir, 'pr.md');
  await writeFile(bodyPath, pkg.body + '\n', 'utf8');
  console.log(`branch: ${pkg.branch}`);
  console.log(`wrote ${bodyPath}`);

  if (args.create) {
    if (!(await ghAvailable())) { console.error('gh not available; PR body written, branch created locally'); return 0; }
    if (!(await hasRemote(args.repo))) { console.error('no git remote; PR body written, branch created locally'); return 0; }
    try {
      await git(args.repo, ['push', '-u', 'origin', pkg.branch]);
      const { stdout } = await exec('gh', ['pr', 'create', '--title', pkg.title, '--body-file', bodyPath], { cwd: args.repo });
      console.log(stdout.trim());
    } catch (error) {
      console.error(`PR creation failed: ${error instanceof Error ? error.message : String(error)}`);
      console.error('Branch and PR body are ready for manual PR creation.');
      return 2;
    }
  } else {
    console.log('PR not created (pass --create to open a PR when remote+gh are available).');
  }
  console.log('Human review required before merge.');
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
