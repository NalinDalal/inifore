#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { scan } from './scan.ts';
import { toMarkdown as inventoryMd } from './report.ts';
import { parseObserveArgs } from './observer/args.ts';
import { gatherDrift } from './agent/gather.ts';
import { buildBrief } from './agent/brief.ts';
import { runFix } from './agent/fixRun.ts';
import { buildPrPackage } from './agent/deliver.ts';

type Scenario = 'success' | 'failure';

interface Args {
  scenario: Scenario;
  outRoot: string;
  keep: boolean;
  agentCmd: string | null;
}

function arg(name: string, argv: readonly string[]): string | null {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === `--${name}`) { const n = argv[i + 1]; if (n && !n.startsWith('--')) return n; }
    if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  }
  return null;
}

function parse(argv: readonly string[]): Args {
  const scenario = (arg('scenario', argv) ?? 'success') as Scenario;
  return {
    scenario: scenario === 'failure' ? 'failure' : 'success',
    outRoot: resolve(arg('out', argv) ?? join(process.cwd(), 'artifacts', 'demo')),
    keep: argv.includes('--keep'),
    agentCmd: arg('agent-cmd', argv),
  };
}

function sh(cmd: string, args: readonly string[], cwd: string): { status: number; out: string } {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return { status: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}
function must(cmd: string, args: readonly string[], cwd: string): string {
  const r = sh(cmd, args, cwd);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed:\n${r.out}`);
  return r.out;
}
function writeJson(path: string, value: unknown) { writeFileSync(path, JSON.stringify(value, null, 2) + '\n', 'utf8'); }
function writeText(path: string, value: string) { writeFileSync(path, value.endsWith('\n') ? value : value + '\n', 'utf8'); }
function nowId() { return new Date().toISOString().replace(/[:.]/g, '-'); }

function makeAgentScript(tmp: string, scenario: Scenario): string {
  const bad = scenario === 'failure';
  const py = bad
    ? [
        "from pathlib import Path",
        "p = Path('src/invoice.mjs')",
        "s = p.read_text()",
        "# Deliberately wrong/incomplete fix: changes formatting but does not handle object amount_paid.",
        "s = s.replace(\"return `$${(amountPaid / 100).toFixed(2)}`;\", \"return `$${(Number(amountPaid) / 100).toFixed(2)}`;\")",
        "p.write_text(s)",
        "print('applied wrong fix')",
      ].join('\n')
    : [
        "from pathlib import Path",
        "p = Path('src/invoice.mjs')",
        "s = p.read_text()",
        "old = \"\"\"export function formatAmount(amountPaid) {\\n  if (typeof amountPaid !== 'number') return String(amountPaid);\\n  return `$${(amountPaid / 100).toFixed(2)}`;\\n}\"\"\"",
        "new = \"\"\"export function formatAmount(amountPaid) {\\n  const cents = amountPaid !== null && typeof amountPaid === 'object' ? amountPaid.amount : amountPaid;\\n  if (typeof cents !== 'number') return String(amountPaid);\\n  return `$${(cents / 100).toFixed(2)}`;\\n}\"\"\"",
        "if old in s:",
        "    p.write_text(s.replace(old, new))",
        "    print('patched')",
        "t = Path('test/invoice.test.mjs')",
        "ts = t.read_text()",
        "if 'object shape' not in ts:",
        "    ts += \"\"\"",
        "",
        "test('formatAmount handles object shape amount_paid', () => {",
        "  assert.equal(formatAmount({ amount: 4200, currency: 'usd' }), '$42.00');",
        "});",
        "",
        "test('firstInvoiceLine renders object shape amount_paid', async () => {",
        "  const fakeFetch = async () => ({ json: async () => ({ data: [{ id: 'in_123', amount_paid: { amount: 4200, currency: 'usd' } }] }) });",
        "  assert.equal(await firstInvoiceLine(fakeFetch), 'in_123: $42.00');",
        "});",
        "\"\"\"",
        "    t.write_text(ts)",
        "    print('tests added')",
      ].join('\n');
  const script = join(tmp, 'agent.sh');
  writeText(script, '#!/usr/bin/env bash\nset -euo pipefail\ncat >/dev/null\npython3 - <<\'PY\'\n' + py + '\nPY\n');
  sh('chmod', ['+x', script], tmp);
  return `bash ${script}`;
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parse(argv);
  const root = resolve(import.meta.dirname, '..');
  const runId = `${nowId()}-${args.scenario}`;
  const outDir = join(args.outRoot, runId);
  mkdirSync(outDir, { recursive: true });

  const tmp = mkdtempSync(join(tmpdir(), 'inifore-demo-'));
  const repo = join(tmp, 'repo');
  const specs = join(tmp, 'specs');
  cpSync(join(root, 'examples/stripe-demo/repo'), repo, { recursive: true });
  cpSync(join(root, 'examples/stripe-demo/specs'), specs, { recursive: true });

  const summary: Record<string, unknown> = {
    runId, scenario: args.scenario, startedAt: new Date().toISOString(),
    stages: {}, artifacts: {}, blocked: false, success: false,
  };

  try {
    // Stage A - repository discovery (real scan)
    const inventory = await scan(repo);
    writeJson(join(outDir, 'inventory.json'), inventory);
    writeText(join(outDir, 'inventory.md'), inventoryMd(inventory));
    summary.stages = { ...(summary.stages as object), A_discovery: { ok: true, filesScanned: inventory.filesScanned, findings: inventory.findings.length, integrations: (inventory.integrations ?? []).length } };
    console.log(`\n== Stage A: Repository discovery ==`);
    console.log(`Files scanned: ${inventory.filesScanned}`);
    const providers = [...new Set(inventory.findings.map(f => f.provider).filter(Boolean))];
    console.log(`Providers detected: ${providers.join(', ') || '(none named)'}`);
    console.log(`Integrations discovered: ${(inventory.integrations ?? []).length}`);
    console.log(`Raw findings (evidence): ${inventory.findings.length}`);
    for (const i of (inventory.integrations ?? [])) {
      const loc = i.evidence[0] ? `${i.evidence[0].file}:${i.evidence[0].line}` : '(no location)';
      console.log(` - [${i.confidence}/${i.direction}] ${i.provider} ${i.type} ${i.target ?? i.packageName ?? ''}  @ ${loc}`);
      if (i.evidence[0]?.snippet) console.log(`   evidence: ${i.evidence[0].snippet}`);
    }
    const unresolved = inventory.findings.filter(f => f.confidence === 'unresolved');
    console.log(`Unresolved findings: ${unresolved.length}`);
    for (const u of unresolved.slice(0, 10)) console.log(` - ${u.provider} ${u.type} ${u.file}:${u.line} (${u.matchedOn})`);

    // Stage B - provider change fixture (controlled simulation)
    const oldSpec = readFileSync(join(specs, 'old.json'), 'utf8');
    const newSpec = readFileSync(join(specs, 'new.json'), 'utf8');
    const providerChange = {
      simulated: true,
      provider: 'Stripe',
      source: 'local controlled spec fixture (examples/stripe-demo/specs)',
      description: 'Invoice amount_paid changed from integer cents to object {amount,currency} (breaking response shape change).',
      before: JSON.parse(oldSpec),
      after: JSON.parse(newSpec),
      evidence: { endpoint: 'GET /v1/invoices', field: 'amount_paid', beforeType: 'integer', afterType: 'object' },
    };
    writeJson(join(outDir, 'provider-change.json'), providerChange);
    console.log(`\n== Stage B: Provider change (controlled simulation) ==`);
    console.log(`${providerChange.provider}: ${providerChange.description}`);

    // Stage C - change detection + impact analysis (real observe + contract match)
    must('git', ['init'], repo);
    must('git', ['add', '.'], repo);
    must('git', ['-c', 'user.email=demo@driftlock.local', '-c', 'user.name=DriftLock Demo', 'commit', '-m', 'init'], repo);
    const port = 10000 + Math.floor(Math.random() * 20000);
    const watchUrl = `http://127.0.0.1:${port}/spec.json`;
    writeText(join(tmp, 'spec.json'), oldSpec);
    writeText(join(tmp, 'serve.mjs'), `import { createServer } from 'node:http';\nimport { readFileSync } from 'node:fs';\nconst server=createServer((_, res) => { res.setHeader('content-type','application/json'); res.end(readFileSync(process.argv[2])); }); server.listen(${port},'127.0.0.1'); process.on('SIGTERM', ()=>server.close(()=>process.exit(0)));\n`);
    const server = spawn(process.execPath, [join(tmp, 'serve.mjs'), join(tmp, 'spec.json')], { stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 300));
    try {
      const driftlockDir = join(repo, '.driftlock');
      mkdirSync(driftlockDir, { recursive: true });
      // real scan+contracts persisted via CLI modules reused by observe path
      must(process.execPath, ['--experimental-strip-types', 'src/cli.ts', repo, '--out', driftlockDir], root);
      must(process.execPath, ['--experimental-strip-types', 'src/contract.ts', repo, '--out', driftlockDir], root);
      must(process.execPath, ['--experimental-strip-types', 'src/observe.ts', repo, `--watch=${watchUrl}`, '--watch-only', '--baseline', join(driftlockDir, 'baseline.json'), '--update'], root);

      // swap to new spec (real change)
      writeText(join(tmp, 'spec.json'), newSpec);
      sh(process.execPath, ['--experimental-strip-types', 'src/observe.ts', repo, `--watch=${watchUrl}`, '--watch-only', '--baseline', join(driftlockDir, 'baseline.json'), '--out', driftlockDir], root);

      const drift = await gatherDrift(parseObserveArgs([repo, `--watch=${watchUrl}`, '--watch-only', '--baseline', join(driftlockDir, 'baseline.json')]), (await import('./observer/fetchSource.ts')).httpFetcher);
      if (!drift.ok) throw new Error(drift.error);
      const brief = buildBrief(drift.context.impacts, drift.context.bodies);
      const impact = { events: drift.context.result.events, impacts: drift.context.impacts, brief, unresolved: drift.context.unreachable };
      writeJson(join(outDir, 'impact.json'), impact);
      summary.stages = { ...(summary.stages as object), C_impact: { ok: true, events: impact.events.length, impacts: impact.impacts.length } };
      console.log(`\n== Stage C: Change detection & impact analysis ==`);
      console.log(`Change events: ${impact.events.length}, impacted call sites: ${impact.impacts.length}`);
      for (const ev of impact.events) console.log(` - event: ${ev.kind} ${ev.provider ?? ''} ${ev.location ?? ''} ${ev.detail ?? ''}`);
      for (const task of brief.tasks) {
        console.log(` - impacted: ${task.file}:${task.line} (reads .${task.reads}, confidence=${task.confidence}, ${task.impactCount} change(s))`);
        console.log(`   snippet: ${task.snippet}`);
        for (const c of task.changes.slice(0, 5)) console.log(`   ${c.kind}: ${c.detail}`);
      }
      if (impact.impacts.length === 0) {
        console.log(' - no impacted integration/call site could be established (blocked)');
        writeText(join(outDir, 'proposed.patch'), '# no impacted integration - no patch generated\n');
        writeJson(join(outDir, 'verification.json'), { blocked: true, reason: 'no_impacted_integration' });
        writeText(join(outDir, 'pr-preview.md'), '# PR BLOCKED\n\nNo affected integration/call site could be established from evidence.\n');
        summary.stages = { ...(summary.stages as object), D_E_remediation: { ok: false, blocked: true, reason: 'no_impacted_integration' }, F_pr: { ok: false, blocked: true } };
        summary.blocked = true; summary.success = false;
        writeJson(join(outDir, 'run-summary.json'), summary);
        console.log('\nRESULT: BLOCKED (no affected integration)');
        return 0;
      }

      // Stage D/E - remediation + independent verification (real runFix)
      const agentCmd = args.agentCmd ?? makeAgentScript(tmp, args.scenario);
      const base = must('git', ['rev-parse', 'HEAD'], repo).trim();
      console.log(`\n== Stage D/E: Remediation + independent verification ==`);
      console.log(`scenario: ${args.scenario} (${args.scenario === 'failure' ? 'deliberately wrong patch' : 'scripted fix'})`);
      const fixResult = await runFix({
        ...parseObserveArgs([repo, `--watch=${watchUrl}`, '--watch-only', '--baseline', join(driftlockDir, 'baseline.json'), '--out', driftlockDir]),
        agent: agentCmd,
        base,
        test: 'node --test test/invoice.test.mjs',
        maxRounds: 2,
        allowDirty: true,
        prepareOnly: false,
        trustAgentProof: false,
        proofMode: 'deterministic',
      }, (await import('./observer/fetchSource.ts')).httpFetcher);

      const diff = sh('git', ['diff', '--unified=5', '--', '.'], repo).out;
      const status = sh('git', ['status', '--porcelain', '--', '.'], repo).out;
      const changedNames = Array.from(new Set(status.split('\n').filter((l: string) => l.trim().length > 0).map((l: string) => l.slice(3).trim()).filter((n: string) => n.length > 0)));
      writeText(join(outDir, 'proposed.patch'), diff || '# no diff\n');
      // Bound check: patch must not modify unrelated files.
      const impactedFiles = new Set(impact.impacts.map((i: any) => i.contract.file));
      const unrelated = changedNames.filter((f: string) => !impactedFiles.has(f) && !f.startsWith('.driftlock/') && !f.includes('test/') && !f.endsWith('.test.mjs') && !f.endsWith('.test.ts') && !f.endsWith('.spec.ts'));
      const bounded = { ok: unrelated.length === 0, changedFiles: changedNames, unrelatedFiles: unrelated, impactedFiles: [...impactedFiles] };
      const verification = { report: fixResult.report, packetPath: fixResult.packetPath, reason: fixResult.reason, exitCode: fixResult.code, diffHash: createHash('sha256').update(diff).digest('hex'), bounded };
      writeJson(join(outDir, 'verification.json'), verification);
      summary.stages = { ...(summary.stages as object), D_E_remediation: { ok: fixResult.report?.proven === true && bounded.ok, exitCode: fixResult.code, proven: fixResult.report?.proven ?? false, stopReason: fixResult.report?.stopReason ?? null, reason: fixResult.reason, bounded } };
      console.log(`\nProposed diff (real):\n${diff || '(no diff)'}`);
      console.log(`Reason/evidence: ${providerChange.description}`);
      console.log(`Bounded to impacted/test/driftlock files: ${bounded.ok ? 'yes' : 'NO - unrelated: ' + unrelated.join(', ')}`);
      console.log(`Verification: ${fixResult.report?.proven ? 'PROVEN' : 'NOT PROVEN'} (${fixResult.report?.stopReason ?? fixResult.reason})`);

      // Stage F - PR artifact (blocked unless proven)
      let prPreview = '';
      let prBlocked = true;
      if (fixResult.report?.proven && bounded.ok) {
        const pkg = buildPrPackage({ report: fixResult.report, base });
        prPreview = `# ${pkg.title}\n\nBranch (suggested): ${pkg.branch}\n\n${pkg.body}\n`;
        prBlocked = false;
      } else {
        const blockReason = !bounded.ok ? `patch touches unrelated files: ${unrelated.join(', ')}` : (fixResult.report?.stopReason ?? fixResult.reason);
        prPreview = `# PR BLOCKED — remediation not proven\n\nScenario: ${args.scenario}\nReason: ${blockReason}\n\n## Bounded check\n${JSON.stringify(bounded, null, 2)}\n\n## Verification\n${JSON.stringify(fixResult.report ?? { reason: fixResult.reason }, null, 2)}\n\n## Proposed diff (not PR-ready)\n\n\`\`\`diff\n${diff.slice(0, 12000)}\n\`\`\`\n\nNo PR was created. Artifact is local only.`;
      }
      writeText(join(outDir, 'pr-preview.md'), prPreview);
      summary.stages = { ...(summary.stages as object), F_pr: { ok: !prBlocked, blocked: prBlocked } };
      summary.blocked = prBlocked;
      summary.success = fixResult.report?.proven === true && bounded.ok;

      // index.html report
      const esc = (v: unknown) => String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      const taskRows = (brief.tasks ?? []).map((t: any) => `<tr><td><code>${esc(t.file)}:${esc(t.line)}</code></td><td><code>.${esc(t.reads)}</code></td><td>${esc(t.confidence)}</td><td>${esc((t.changes||[]).map((c:any)=>c.detail).join(' | '))}</td></tr>`).join('');
      const gates = (fixResult.report?.rounds?.flatMap((r: any) => r.proof?.gates ?? []) ?? []).map((g: any) => `<li class="${g.passed?'ok':'bad'}">${g.passed?'PASS':'FAIL'} <b>${esc(g.name)}</b>: ${esc(g.detail)}</li>`).join('');
      const proofStatus = fixResult.report?.proven ? 'PROVEN (local PR artifact generated)' : `NOT PROVEN / BLOCKED (${esc(fixResult.report?.stopReason ?? fixResult.reason)})`;
      const whyBlocked = !fixResult.report?.proven ? `<p><b>Why blocked:</b> Independent verification did not prove the fix. ${esc(fixResult.report?.rounds?.[0]?.proof?.gates?.find((g:any)=>!g.passed)?.detail ?? fixResult.reason)}</p>` : `<p><b>Why proven:</b> the patched code passes green tests, the base revision fails the same discriminating checks (red gate), and changed contract reads conform to the new spec.</p>`;
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>Inifore Demo ${esc(runId)}</title>
<style>body{font-family:ui-sans-serif,system-ui;margin:32px;max-width:1120px;line-height:1.45;color:#111}pre{background:#f6f6f6;padding:12px;overflow:auto;border:1px solid #ddd}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:6px 8px;vertical-align:top;font-size:14px}th{background:#fafafa;text-align:left}.ok{color:#0a7}.bad{color:#b00}.muted{color:#555}code{background:#f2f2f2;padding:1px 4px}.pill{display:inline-block;padding:2px 8px;border:1px solid #ccc;border-radius:999px;font-size:12px}</style></head>
<body>
<h1>Inifore Demo Run</h1>
<p class="muted">Run <code>${esc(runId)}</code> · Scenario <code>${esc(args.scenario)}</code> <span class="pill">controlled local fixture</span> <span class="pill">no external PR</span></p>
<p><b>Product flow:</b> real repo scan → provider change (simulated fixture) → real impact analysis → real patch/remediation → independent verification → local PR preview (or blocked).</p>

<h2>1. What changed (provider)</h2>
<p><b>${esc(providerChange.provider)}</b>: ${esc(providerChange.description)}</p>
<p class="muted">Source: ${esc(providerChange.source)}. Evidence: <code>${esc(providerChange.evidence.endpoint)}</code> field <code>${esc(providerChange.evidence.field)}</code> ${esc(providerChange.evidence.beforeType)} → ${esc(providerChange.evidence.afterType)}.</p>

<h2>2. What Inifore found in the repo (real scan)</h2>
<p>Files scanned: <b>${inventory.filesScanned}</b>. Integrations: <b>${(inventory.integrations ?? []).length}</b>. Findings: <b>${inventory.findings.length}</b>.</p>
<table><tr><th>Confidence/Direction</th><th>Provider</th><th>Type</th><th>Target</th><th>Evidence</th></tr>
${(inventory.integrations ?? []).map((i:any)=>`<tr><td>${esc(i.confidence)}/${esc(i.direction)}</td><td>${esc(i.provider)}</td><td>${esc(i.type)}</td><td><code>${esc(i.target ?? i.packageName ?? '')}</code></td><td><code>${esc(i.evidence?.[0]?.file ?? '')}:${esc(i.evidence?.[0]?.line ?? '')}</code><br><span class="muted">${esc(i.evidence?.[0]?.snippet ?? '')}</span></td></tr>`).join('')}
</table>

<h2>3. Why this code is affected (real impact)</h2>
<p>Change events: <b>${impact.events.length}</b>. Impacted call sites: <b>${impact.impacts.length}</b>.</p>
<table><tr><th>Affected source</th><th>Reads</th><th>Confidence</th><th>Change evidence</th></tr>${taskRows || '<tr><td colspan="4">No impacted call site established.</td></tr>'}</table>

<h2>4. What changed in code (real proposed patch)</h2>
<p class="muted">Agent command was bounded to the demo scenario; verification is independent.</p>
<pre>${esc(diff || '(no diff)')}</pre>

<h2>5. Independent verification</h2>
<p class="${fixResult.report?.proven ? 'ok':'bad'}"><b>${proofStatus}</b></p>
${whyBlocked}
<ul>${gates || '<li class="muted">No gate results.</li>'}</ul>
<pre>${esc(JSON.stringify({proven:fixResult.report?.proven, stopReason:fixResult.report?.stopReason, needsHumanReview:fixResult.report?.needsHumanReview, changedFiles:fixResult.report?.changedFiles, testIntegrity:fixResult.report?.integrity, caveats:fixResult.report?.unverified}, null, 2))}</pre>

<h2>6. PR artifact</h2>
<p class="muted">${prBlocked ? 'Blocked: no proven PR artifact generated.' : 'Local PR preview generated (no PR created/pushed).'}</p>
<pre>${esc(prPreview)}</pre>

<h2>What is real vs simulated</h2>
<ul>
<li><b>Real:</b> scan/inventory, contract capture, drift diff, impact mapping, remediation loop, red/green/conformance proof, diff/PR artifact generation.</li>
<li><b>Simulated/controlled:</b> provider change comes from local versioned spec fixtures; default demo agent is a scripted local command for reproducibility (not live monitoring, not an external LLM).</li>
</ul>
</body></html>`;
      writeText(join(outDir, 'index.html'), html);

      console.log(`\n== Stage F: PR artifact ==`);
      console.log(prBlocked ? `BLOCKED (${fixResult.report?.stopReason ?? fixResult.reason})` : 'PR preview generated (local artifact only)');
      console.log(`\nArtifacts: ${outDir}`);
    } finally {
      server.kill('SIGTERM');
    }
  } finally {
    summary.finishedAt = new Date().toISOString();
    writeJson(join(outDir, 'run-summary.json'), summary);
    if (!args.keep) rmSync(tmp, { recursive: true, force: true });
  }

  console.log(`\nRESULT: ${summary.success ? 'SUCCESS (proven)' : 'BLOCKED/NOT PROVEN'}`);
  // Exit 0 when the demo completed and produced artifacts (blocked is a valid, reported outcome).
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
