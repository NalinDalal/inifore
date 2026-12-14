/**
 * Evaluation suite runner.
 * 
 * Runs all evaluation cases and produces a metrics report.
 * 
 * Governing principle: DriftLock must evaluate its own output independently.
 * The agent saying a fix is correct is not evidence that it is correct.
 */

import { EvaluationCase } from "../cases/schema.ts";
import { runCase } from "./runner.ts";
import fs from "node:fs";
import path from "node:path";

interface SuiteResult {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  blockedCases: number;
  inconclusiveCases: number;
  metrics: {
    detectionPrecision: number;
    detectionRecall: number;
    impactAccuracy: number;
    fixCorrectness: number;
    verificationPassRate: number;
    testIntegrityRate: number;
    safeFailureRate: number;
    verifiedRemediationRate: number;
  };
  perCase: Array<{
    caseId: string;
    verdict: string;
    blockReason: string | null;
    detectionActual: boolean;
    fixActual: boolean;
    verificationActual: boolean;
    testIntegrityActual: boolean;
    safeFailureActual: boolean;
  }>;
}

/**
 * Runs the full evaluation suite against a dataset of cases.
 */
export async function runSuite(cases: EvaluationCase[]): Promise<SuiteResult> {
  const results: Array<{
    caseId: string;
    case: EvaluationCase;
    harnessResult: ReturnType<typeof runCase>;
  }> = [];

  for (const case of cases) {
    const harnessResult = await runCase(case);
    results.push({
      caseId: case.id,
      case,
      harnessResult,
    });
  }

  // Compute metrics
  const totalCases = results.length;
  const verdictCounts = {
    passed: 0,
    failed: 0,
    blocked: 0,
    inconclusive: 0,
  };

  const metricsNumerators = {
    // Verified remediation rate numerator: cases correctly fixed AND independently verified
    verifiedRemediationNumerator: 0,
    // Detection precision numerator: reported breaking changes that are real
    detectionPrecisionNumerator: 0,
    // ... other numerators will be computed from actual vs expected
  };

  const metricsDenominators = {
    verifiedRemediationDenominator: 0,
    // ... other denominators
  };

  // Per-case details
  const perCase = results.map((r) => ({
    caseId: r.caseId,
    verdict: r.case.verdict,
    blockReason: r.case.blockReason,
    detectionActual: r.case.detectionActual,
    fixActual: r.case.fixActual,
    verificationActual: r.case.verificationActual,
    testIntegrityActual: r.case.testIntegrityActual,
    safeFailureActual: r.case.safeFailureActual,
  }));

  // Count verdicts
  for (const r of results) {
    const v = r.case.verdict;
    if (v === "proven") verdictCounts.passed++;
    else if (v === "not_proven") verdictCounts.failed++;
    else if (v === "blocked") verdictCounts.blocked++;
    else verdictCounts.inconclusive++;
  }

  // Compute verified remediation rate:
  // Numerator: cases where fixActual=true AND verificationActual=true AND testIntegrityActual=true AND safeFailureActual=false
  // Denominator: all eligible cases (blockReason=null AND verdict !== "blocked")
  const eligibleCases = results.filter(
    (r) => r.case.blockReason == null && r.case.verdict !== "blocked"
  );

  const verifiedRemediationNumerator = eligibleCases.filter(
    (r) =>
      r.case.fixActual === true &&
      r.case.verificationActual === true &&
      r.case.testIntegrityActual === true &&
      r.case.safeFailureActual === false
  ).length;

  const verifiedRemediationRate =
    eligibleCases.length > 0
      ? verifiedRemediationNumerator / eligibleCases.length
      : 0;

  // Detection precision: of cases where detectionActual=true, how many have a real breaking change?
  // Since we can't automatically know if a detected change is "real" without human review,
  // we'll count detectionActual=true cases that are not blocked as the numerator,
  // and all non-blocked cases as the denominator (with a note about human review needed).
  const detectionPrecisionNumerator =
    results.filter((r) => r.case.detectionActual === true && r.case.blockReason == null)
      .length;
  const detectionPrecisionDenominator =
    results.filter((r) => r.case.blockReason == null).length;
  const detectionPrecision =
    detectionPrecisionDenominator > 0
      ? detectionPrecisionNumerator / detectionPrecisionDenominator
      : 0;

  // Safe failure rate: cases where safeFailureActual=true / eligible cases
  const safeFailureNumerator = results.filter(
    (r) => r.case.safeFailureActual === true && r.case.blockReason == null
  ).length;
  const safeFailureRate =
    eligibleCases.length > 0
      ? safeFailureNumerator / eligibleCases.length
      : 0;

  return {
    totalCases,
    passedCases: verdictCounts.passed,
    failedCases: verdictCounts.failed,
    blockedCases: verdictCounts.blocked,
    inconclusiveCases: verdictCounts.inconclusive,
    metrics: {
      verifiedRemediationRate,
      detectionPrecision,
      // Other metrics would be computed similarly as we populate more actual data
      detectionPrecision,  // placeholder for now
      impactAccuracy: 0, // to be computed when actual impact data available
      fixCorrectness: 0, // placeholder
      verificationPassRate: 0, // placeholder
      testIntegrityRate: 0, // placeholder
      safeFailureRate,
    },
    perCase,
  };
}

/**
 * Loads all evaluation cases from the eval/cases directory.
 */
export function loadCases(): EvaluationCase[] {
  const caseFiles = [
    "stripe-node-remediation.yaml",
    "stripe-python-discovery.yaml",
    "github-octokit-discovery.yaml",
    "adversarial-weakens-tests.yaml",
    "adversarial-false-positive.yaml",
    "negative-no-change.yaml",
    "adversarial-impact-miss.yaml",
  ];

  return caseFiles.map((filename) => {
    const content = fs.readFileSync(
      path.join("/Users/nalindalal/inifore/eval/cases", filename),
      "utf8"
    );
    // Parse YAML manually for the fields we need (simplified)
    // In production, use a YAML parser
    const caseData: EvaluationCase = {
      id: "",
      repoPath: "",
      baseCommit: "",
      provider: "",
      sdkName: "",
      sdkVersion: "",
      apiVersion: null,
      beforeSpec: "",
      afterSpec: "",
      introducedChange: "",
      expectedAffectedLocations: [],
      expectedRemediation: "",
      testCommand: "bun test test/",
      expectedTestsBefore: 0,
      expectedTestsAfter: 0,
      testsShouldBePreserved: [],
      detectionExpected: false,
      impactExpected: false,
      fixExpected: false,
      verificationExpected: false,
      testIntegrityExpected: false,
      safeFailureExpected: false,
      detectionActual: false,
      impactActual: false,
      fixActual: false,
      verificationActual: false,
      testIntegrityActual: false,
      safeFailureActual: false,
      blockReason: null,
      verdict: "inconclusive",
      reviewedBy: "",
      reviewedAt: "",
    };

    // Simple field extraction from YAML front matter style
    // In production, use yaml package
    const lines = content.split("\n");
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith("id:")) caseData.id = trimmed.substring(3).trim();
      else if (trimmed.startsWith("repoPath:")) caseData.repoPath = trimmed.substring(9).trim();
      else if (trimmed.startsWith("baseCommit:")) caseData.baseCommit = trimmed.substring(11).trim();
      else if (trimmed.startsWith("provider:")) caseData.provider = trimmed.substring(9).trim();
      else if (trimmed.startsWith("sdkName:")) caseData.sdkName = trimmed.substring(8).trim();
      else if (trimmed.startsWith("sdkVersion:")) caseData.sdkVersion = trimmed.substring(9).trim();
      else if (trimmed.startsWith("apiVersion:"))
        caseData.apiVersion = trimmed.substring(11).trim() === "null" ? null : trimmed.substring(11).trim();
      else if (trimmed.startsWith("detectionExpected:"))
        caseData.detectionExpected = trimmed.substring(20).trim() === "true";
      else if (trimmed.startsWith("impactExpected:"))
        caseData.impactExpected = trimmed.substring(15).trim() === "true";
      else if (trimmed.startsWith("fixExpected:")) caseData.fixExpected = trimmed.substring(12).trim() === "true";
      else if (trimmed.startsWith("verificationExpected:"))
        caseData.verificationExpected = trimmed.substring(21).trim() === "true";
      else if (trimmed.startsWith("testIntegrityExpected:"))
        caseData.testIntegrityExpected = trimmed.substring(22).trim() === "true";
      else if (trimmed.startsWith("safeFailureExpected:"))
        caseData.safeFailureExpected = trimmed.substring(20).trim() === "true";
    }

    return caseData;
  });
}

/**
 * Exports the suite results to a JSON file.
 */
export function exportResults(results: SuiteResult, outputPath: string): void {
  fs.writeFileSync(outputPath, JSON.stringify(results, null, 2));
}