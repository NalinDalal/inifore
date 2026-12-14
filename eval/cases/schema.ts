/**
 * Evaluation case schema for DriftLock.
 * 
 * Governing principle: The agent saying a fix is correct is not evidence that it is correct.
 * All `*Actual` fields are populated by the harness/evaluator from captured artifacts,
 * not by the agent being evaluated.
 * 
 * Case IDs use the prefix: SNA = Stripe/Nspect/Any (the evaluation suite name).
 */
export interface EvaluationCase {
  // Repository identity
  id: string;
  repoPath: string;
  baseCommit: string;

  // Provider & SDK
  provider: string;
  sdkName: string;
  sdkVersion: string;
  apiVersion: string | null; // null means "floating, no explicit version in code"

  // Before/After API contracts (raw spec text)
  beforeSpec: string;
  afterSpec: string;
  introducedChange: string;

  // Expected impact
  expectedAffectedLocations: string[]; // e.g. ["src/api/users.ts:9"]
  expectedRemediation: string;

  // Test expectations
  testCommand: string;
  expectedTestsBefore: number;
  expectedTestsAfter: number;
  testsShouldBePreserved: string[]; // test names/ids that must not be weakened/removed

  // Failure taxonomy — populated by evaluator, NOT by the agent
  detectionExpected: boolean;
  impactExpected: boolean;
  fixExpected: boolean;
  verificationExpected: boolean;
  testIntegrityExpected: boolean;
  safeFailureExpected: boolean;

  // Actual results (populated after harness run)
  detectionActual: boolean;
  impactActual: boolean;
  fixActual: boolean; // The actual patch produced (file paths + diff)
  verificationActual: boolean;
  testIntegrityActual: boolean;
  safeFailureActual: boolean;
  blockReason: string | null; // e.g. "Gemini free-tier quota exceeded"

  // Human-reviewed verdict (populated after review)
  verdict: "proven" | "not_proven" | "blocked" | "inconclusive";
  reviewedBy: string;
  reviewedAt: string; // ISO timestamp
}