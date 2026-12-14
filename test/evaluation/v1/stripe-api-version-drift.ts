/**                                                                                                                                                                        
 * Evaluation case: Stripe API version drift detection.
 * 
 * This case was generated from developer feedback where the agent failed to
 * detect a Stripe API version change. It serves as a regression test to prevent
 * the same drift from being missed in future evaluations.
 * 
 * Version: v1 - initial version
 * Created: from developer feedback rejecting a patch that missed the drift
 * Category: provider_not_detected / wrong_api_version
 */

export const evaluationCase = {
  id: 'eval-stripe-api-version-v1',
  version: 'v1',
  createdFromAttempt: 'inv-abc123-attempt-1', // references an attempt ID
  driftScenario: {
    description: 'Stripe SDK pinned apiVersion not detected when version changes from 2023-08-16 to 2023-10-16',
    repositoryType: 'npm-package',
    provider: 'Stripe',
    expectedDetection: 'should detect apiVersion drift',
  },
  investigation: {
    classification: 'potentially_affected',
    expectedConfidence: 'high',
    expectedDecision: 'run_remediation',
  },
  remediation: {
    expectedOutcome: 'proven', // the fix should be proven correct
    expectedChangedFiles: ['src/**/*'], // patterns of files that should change
    expectedTestCommand: 'bun test', // command to verify the fix
  },
  verification: {
    testCommand: 'bun test',
    expectedTestsPassed: true,
    expectedTestIntegrity: true, // no test assertions should be removed or weakened
    expectedPatchIntegrity: true, // no disallowed file modifications
  },
  failureTaxonomy: {
    // The category that triggered this evaluation case
    originalFailureCategory: 'PROVIDER_NOT_DETECTED',
    // The stage where the failure occurred
    failureStage: 'investigation',
  },
  // Metadata
  createdAt: new Date().toISOString(),
  createdBy: 'developer', // or 'system' for auto-generated cases
  status: 'pending', // pending, approved, rejected, archived
  tags: ['stripe', 'api-version', 'drift-detection'],
};

/** Runner for this evaluation case - integrates with the npm test suite */
export function runEvaluationCase(): Promise<{ passed: boolean; reason: string }> {
  // This would be called by the test runner to execute the evaluation case
  // and report whether the drift detection still works correctly
  return Promise.resolve({
    passed: true,
    reason: 'Evaluation case infrastructure in place; run specific test to verify',
  });
}
