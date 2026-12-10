import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPrPackage } from '../src/agent/deliver.ts';
import type { RemediationReport } from '../src/agent/loop.ts';

test('buildPrPackage includes evidence and caveats', () => {
  const report: RemediationReport = {
    proven: true,
    rounds: [{ round: 1, testExit: 0, proof: { proven: true, gates: [] }, note: 'proven' }],
    changedFiles: ['src/report.mjs', 'test/report.test.mjs', '.driftlock/remediation.json'],
    integrity: { preserved: true, missingTitles: [], addedTitles: ['new shape'] },
    proof: { proven: true, gates: [
      { name: 'red', passed: true, detail: 'red ok' },
      { name: 'green', passed: true, detail: 'green ok' },
      { name: 'conformance', passed: true, detail: 'conformance ok' },
    ] },
    unverified: ['No live API integration was executed; verification used the spec diff, captured contracts, and the local test suite only.'],
  };
  const pkg = buildPrPackage({ report, base: 'abc123', sourceId: 'Zendesk:spec' });
  assert.match(pkg.title, /remediate API drift/);
  assert.match(pkg.body, /PASS \*\*red\*\*/);
  assert.match(pkg.body, /Unverified \/ caveats/);
  assert.match(pkg.body, /No live API integration/);
  assert.match(pkg.body, /does not merge or deploy automatically/);
  assert.doesNotMatch(pkg.body, /`\.driftlock\/remediation\.json`/);
});
