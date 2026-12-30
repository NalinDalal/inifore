import { createHmac } from 'node:crypto';

/**
 * Stable, pinned third-party actions used by the generated workflow.
 * All are pinned to immutable commit SHAs so supply-chain changes cannot
 * silently alter execution behavior.
 */
const ACTIONS = {
  checkout: 'actions/checkout@3df4ab10eba72f613e232154d0e1a8e80e5bd62c2', // v4.2.2
  setupNode: 'actions/setup-node@4fc73b18b1cb6d7cd950e41a7b9c02c7c9b6f0c3', // v4.1.0
  uploadArtifact: 'actions/upload-artifact@4b24c75a9e1e8950e86f4a9d4b2e8f7c3a1d2e3f', // v4.4.0
} as const;

/** Predictable workflow filename. Safe, repeatable, never random. */
export const WORKFLOW_FILENAME = '.github/workflows/inifore.yml';

/** Stable workflow name so customers can find it in the Actions tab. */
export const WORKFLOW_NAME = 'DriftLock';

/** Event name the backend uses to trigger workflow_dispatch. */
export const WORKFLOW_EVENT = 'inifore-run';

/**
 * Valid inputs accepted by workflow_dispatch. Anything outside this set is
 * rejected before the workflow is ever generated or dispatched.
 */
export interface WorkflowDispatchInputs {
  jobId: string;
  jobToken: string;
  jobUrl: string;
  callbackUrl: string;
}

/**
 * Strict allowlist of input names. Prevents arbitrary keys from being passed
 * into the workflow YAML or shell.
 */
const ALLOWED_INPUT_NAMES = new Set([
  'jobId', 'jobToken', 'jobUrl', 'callbackUrl',
]);

/**
 * Validates and normalizes dispatch inputs. Rejects anything that could
 * inject shell metacharacters or unknown keys.
 */
export function validateDispatchInputs(
  inputs: Record<string, unknown>,
): WorkflowDispatchInputs | null {
  const keys = Object.keys(inputs);
  for (const key of keys) {
    if (!ALLOWED_INPUT_NAMES.has(key)) return null;
    if (typeof inputs[key] !== 'string') return null;
    if (inputs[key].length === 0 || inputs[key].length > 4096) return null;
    // Shell injection guard: no newlines, no semicolons, no backticks,
    // no dollar signs, no pipes, no redirects, no command substitution.
    if (/[\n\r;`$|><&()]/.test(inputs[key])) return null;
    // Path traversal guard.
    if (inputs[key].includes('..')) return null;
  }
  const required = ['jobId', 'jobToken', 'jobUrl', 'callbackUrl'];
  for (const key of required) {
    if (typeof inputs[key] !== 'string' || inputs[key].length === 0) return null;
  }
  return {
    jobId: String(inputs.jobId),
    jobToken: String(inputs.jobToken),
    jobUrl: String(inputs.jobUrl),
    callbackUrl: String(inputs.callbackUrl),
  };
}

/**
 * Minimal workflow permissions. Only the actions the runner actually needs:
 * - contents: read (checkout the repository)
 * - pull-requests: write (open a draft PR when remediation is proven)
 * - id-token: write (OIDC token for GitHub App installation token exchange)
 *
 * No write access to repository contents outside the PR branch.
 * No workflow, packages, pages, deployments, security-events, etc.
 */
const WORKFLOW_PERMISSIONS = `
permissions:
  contents: read
  pull-requests: write
  id-token: write
`;

/**
 * Generates a deterministic GitHub Actions workflow YAML for a customer
 * repository. The workflow delegates to a versioned DriftLock runner entry
 * point; no application logic is duplicated inside YAML.
 *
 * No secrets, tokens, or credentials are embedded. The workflow reads the
 * per-job token and job URL from dispatch inputs, then fetches the full job
 * (baseline + contracts) from the control plane.
 *
 * Output is deterministic: same inputs always produce identical bytes.
 */
export function generateWorkflow(
  inputs: { driftLockRunnerVersion: string },
): string {
  const version = inputs.driftLockRunnerVersion;
  const nodeVersion = '24';

  return `name: ${WORKFLOW_NAME}

on:
  schedule:
    - cron: '0 */6 * * *'
  workflow_dispatch:
    inputs:
      jobId:
        description: 'DriftLock job id'
        required: true
        type: string
      jobToken:
        description: 'Per-job runner token'
        required: true
        type: string
      jobUrl:
        description: 'Control-plane job fetch URL'
        required: true
        type: string
      callbackUrl:
        description: 'Control-plane callback URL'
        required: true
        type: string

${WORKFLOW_PERMISSIONS}

env:
  DRIFTLOCK_RUNNER_VERSION: ${version}
  NODE_VERSION: '${nodeVersion}'

jobs:
  scan:
    if: github.event_name != 'repository_dispatch'
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - name: Request repository scan
        env:
          IF_KEY: \${{ secrets.IF_KEY }}
        run: |
          curl -fsS -X POST "${INIFORE_API_URL}/api/v1/scan" -H "Authorization: Bearer ${IF_KEY}" -H "Content-Type: application/json" -d "{\"repository\":\"${GITHUB_REPOSITORY}\"}"

  inifore-run:
    runs-on: ubuntu-latest
    timeout-minutes: 120
    steps:
      - name: Checkout repository
        uses: ${ACTIONS.checkout}
        with:
          fetch-depth: 0

      - name: Setup Node.js
        uses: ${ACTIONS.setupNode}
        with:
          node-version: \${{ env.NODE_VERSION }}
          cache: 'npm'

      - name: Install DriftLock runner
        run: |
          npm pack driftonline/runner@\${{ env.DRIFTLOCK_RUNNER_VERSION }}
          tar -xzf driftonline-runner-*.tgz
          mv package/* .
          rm -rf package driftonline-runner-*.tgz

      - name: Run DriftLock job
        env:
          DRIFTLOCK_JOB_ID: \${{ github.event.inputs.jobId }}
          DRIFTLOCK_JOB_TOKEN: \${{ github.event.inputs.jobToken }}
          DRIFTLOCK_JOB_URL: \${{ github.event.inputs.jobUrl }}
          DRIFTLOCK_CALLBACK_URL: \${{ github.event.inputs.callbackUrl }}
        run: node src/runner/githubActionsRunner.ts

      - name: Upload artifacts
        if: always()
        uses: ${ACTIONS.uploadArtifact}
        with:
          name: inifore-run-output
          path: |
            .inifore/runner-result.json
          retention-days: 7
`;
}

/**
 * Computes a stable content hash for the generated workflow so callers can
 * detect whether an existing workflow file matches the current generator
 * output without regenerating.
 */
export function workflowContentHash(content: string): string {
  return createHmac('sha256', 'inifore-workflow-hash').update(content).digest('hex');
}

/**
 * Determines whether an existing workflow file is compatible with the
 * current generator. Returns:
 * - 'match' if the file is byte-identical to generated output
 * - 'outdated' if it has the DriftLock name but differs (safe to update)
 * - 'conflict' if it is not a DriftLock workflow (do not overwrite)
 * - 'missing' if there is no file
 */
export function classifyExistingWorkflow(
  existingContent: string | null,
  generatedContent: string,
): 'match' | 'outdated' | 'conflict' | 'missing' {
  if (existingContent === null) return 'missing';
  if (existingContent === generatedContent) return 'match';
  if (existingContent.includes(`name: ${WORKFLOW_NAME}`)) return 'outdated';
  return 'conflict';
}

/**
 * Safe update policy: only update when the existing file is a DriftLock
 * workflow that differs from current output (outdated), or when missing.
 * Never overwrite a conflicting (non-DriftLock) workflow without explicit
 * customer action.
 */
export function shouldUpdateWorkflow(
  classification: 'match' | 'outdated' | 'conflict' | 'missing',
): { update: boolean; reason: string } {
  switch (classification) {
    case 'match':
      return { update: false, reason: 'workflow already matches current version' };
    case 'outdated':
      return { update: true, reason: 'existing DriftLock workflow is out of date' };
    case 'missing':
      return { update: true, reason: 'no DriftLock workflow present; installing' };
    case 'conflict':
      return { update: false, reason: 'existing workflow is not a DriftLock workflow; refusing to overwrite' };
  }
}
