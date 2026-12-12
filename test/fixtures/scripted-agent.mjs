// Scripted stand-in for an external coding agent, used only by the acceptance
// test. It proves the plumbing: DriftLock decides what to run, this script
// reads the repository, then DriftLock verifies every claim and every gate.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const prompt = process.argv.slice(2).join(' ');
const decisionPath = /Write the decision JSON to:\s*(\S+)/i.exec(prompt)?.[1]
  ?? /decision JSON to:\s*(\S+)/i.exec(prompt)?.[1]
  ?? null;

function readSource(path) {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

if (decisionPath !== null && /investigation packet/i.test(prompt)) {
  const sourcePath = 'src/invoice.mjs';
  const source = readSource(sourcePath);
  const line = source
    .split('\n')
    .findIndex((text) => text.includes('amount_paid')) + 1;
  const affected = line > 0;
  const decision = {
    repo: process.cwd(),
    eventId: 'scripted-investigation',
    provider: 'Stripe',
    classification: affected ? 'affected' : 'not_affected',
    confidence: affected ? 'high' : 'medium',
    summary: affected
      ? `src/invoice.mjs:${line} reads amount_paid as a number and formats it with /100; the upstream contract now types it as an object.`
      : 'No read of the changed field was found in the repository.',
    citations: affected
      ? [`src/invoice.mjs:${line}`]
      : ['src/invoice.mjs:1'],
    impactedFiles: affected ? [`src/invoice.mjs:${line}`] : [],
    nextAction: affected ? 'remediate' : 'none',
  };
  writeFileSync(decisionPath, `${JSON.stringify(decision, null, 2)}\n`);
  process.exit(0);
}

const sourcePath = 'src/invoice.mjs';
const source = readSource(sourcePath);
if (!source.includes('amountPaid.amount')) {
  const replacement = [
    'export function formatAmount(amountPaid) {',
    "  if (amountPaid !== null && typeof amountPaid === 'object') {",
    '    return formatAmount(amountPaid.amount ?? 0);',
    '  }',
    "  if (typeof amountPaid !== 'number') return String(amountPaid);",
    "  return '$' + (amountPaid / 100).toFixed(2);",
    '}',
  ].join('\n');
  writeFileSync(sourcePath, source.replace(
    /export function formatAmount\(amountPaid\) \{[\s\S]*?\n\}/,
    () => replacement,
  ));
}

const testPath = 'test/invoice-object.test.mjs';
if (!existsSync(testPath)) {
  writeFileSync(testPath, `import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAmount } from '../src/invoice.mjs';

test('formatAmount handles an object amount_paid', () => {
  assert.equal(formatAmount({ amount: 4200, currency: 'usd' }), '$42.00');
});
`);
}
process.exit(0);
