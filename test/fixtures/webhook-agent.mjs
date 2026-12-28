// Scripted stand-in for an external coding agent on the Stripe webhook fixture.
// Used only by the API acceptance test to prove the product flow (connect ->
// detect -> impact -> investigate -> remediate -> prove) is wired end to end.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const prompt = process.argv.slice(2).join(' ');
const decisionPath = /Write the decision JSON to:\s*(\S+)/i.exec(prompt)?.[1]
  ?? /decision JSON to:\s*(\S+)/i.exec(prompt)?.[1]
  ?? null;

if (decisionPath !== null && /investigation packet/i.test(prompt)) {
  const source = readFileSync('src/webhook.mjs', 'utf8');
  const line = source.split('\n').findIndex((text) => text.includes('requirements?.errors')) + 1;
  const decision = {
    repo: process.cwd(),
    eventId: 'scripted-webhook-investigation',
    provider: 'Stripe',
    classification: 'affected',
    confidence: 'high',
    summary: `src/webhook.mjs:${line} treats any requirements.errors entry as blocking; Stripe now includes eventually_due errors in that array.`,
    citations: [`src/webhook.mjs:${line}`],
    impactedFiles: [`src/webhook.mjs:${line}`],
    nextAction: 'remediate',
  };
  writeFileSync(decisionPath, `${JSON.stringify(decision, null, 2)}\n`);
  process.exit(0);
}

const sourcePath = 'src/webhook.mjs';
const source = readFileSync(sourcePath, 'utf8');
if (!source.includes('blockingErrors')) {
  const original = `export function classifyAccount(event) {
  const account = event.data.object;
  return {
    accountId: account.id,
    status: (account.requirements?.errors ?? []).length > 0 ? 'blocked' : 'active',
    errors: account.requirements?.errors ?? [],
    eventuallyDue: account.requirements?.eventually_due ?? [],
  };
}`;
  const fixed = `export function classifyAccount(event) {
  const account = event.data.object;
  const errors = account.requirements?.errors ?? [];
  const currentlyDue = account.requirements?.currently_due ?? [];
  const eventuallyDue = account.requirements?.eventually_due ?? [];
  const blockingErrors = errors.filter(
    (error) => currentlyDue.includes(error.requirement) || !eventuallyDue.includes(error.requirement)
  );
  const eventuallyDueErrors = errors.filter((error) => eventuallyDue.includes(error.requirement));
  return {
    accountId: account.id,
    status: blockingErrors.length > 0 ? 'blocked' : 'active',
    errors,
    blockingErrors,
    eventuallyDueErrors,
    eventuallyDue,
  };
}`;
  if (!source.includes(original)) throw new Error('unexpected fixture source');
  writeFileSync(sourcePath, source.replace(original, fixed));
}

const testPath = 'test/webhook.test.mjs';
let tests = existsSync(testPath) ? readFileSync(testPath, 'utf8') : '';
if (!tests.includes('eventually due error does not block account')) {
  tests = tests.replace(
    "test('handleAccountUpdated reports account id', () => {",
    `test('eventually due error does not block account', () => {
  const event = { data: { object: { id: 'acct_4', requirements: { errors: [{ requirement: 'business_profile.url', code: 'invalid' }], currently_due: [], eventually_due: ['business_profile.url'] } } } };
  const result = classifyAccount(event);
  assert.equal(result.status, 'active');
  assert.equal(result.errors.length, 1);
  assert.equal(result.eventuallyDueErrors.length, 1);
});

test('mixed blocking and eventually_due errors: currently due still blocks', () => {
  const event = { data: { object: { id: 'acct_5', requirements: { errors: [{ requirement: 'business_profile.name', code: 'missing' }, { requirement: 'business_profile.url', code: 'invalid' }], currently_due: ['business_profile.name'], eventually_due: ['business_profile.url'] } } } };
  const result = classifyAccount(event);
  assert.equal(result.status, 'blocked');
  assert.equal(result.blockingErrors.length, 1);
  assert.equal(result.eventuallyDueErrors.length, 1);
});

test('handleAccountUpdated reports account id', () => {`,
  );
  writeFileSync(testPath, tests);
}
process.exit(0);
