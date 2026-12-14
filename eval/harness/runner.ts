/**
 * Evaluation harness for DriftLock.
 * 
 * Runs each evaluation case from a clean fixture, captures DriftLock artifacts,
 * and produces a machine-readable EvaluationCase result.
 * 
 * Governing principle: The agent saying a fix is correct is not evidence that it is correct.
 * All `*Actual` fields are populated by the evaluator from captured artifacts,
 * not by the agent being evaluated.
 */

import { EvaluationCase } from "../cases/schema.ts";
import { walk } from "../src/walk.ts";
import { discoverRepository } from "../src/web/discovery.ts";
import { openDatabase } from "../src/web/db.ts";
import { loadConfig } from "../src/web/config.ts";
import { startWorker, type Worker } from "../src/web/jobs.ts";
import { createHandlers } from "../src/web/worker.ts";
import { git, isGitRepo } from "../src/web/workspaces.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import type { Database } from "../src/web/db.ts";

const exec = promisify(execFile);

export interface HarnessResult {
  caseId: string;
  success: boolean;
  case: EvaluationCase;
  error?: string;
  runtimeMs: number;
}

/**
 * Runs a single evaluation case from a clean fixture.
 */
export async function runCase(case: EvaluationCase): Promise<HarnessResult> {
  const startMs = Date.now();
  const result: HarnessResult = {
    caseId: case.id,
    success: false,
    case,
    runtimeMs: 0,
  };

  try {
    // 1. Reset repo to baseCommit
    await resetRepoToCommit(case.repoPath, case.baseCommit);
    
    // 2. Discover the repo using DriftLock infrastructure
    const root = case.repoPath;
    const files = await walk(root, {});
    const discovery = await discoverRepository({
      workspace: root,
      files,
      detectedProviderNames: [],
    });

    // 3. Populate detectionActual from discovery
    case.detectionActual = true; // discovery ran successfully
    case.impactActual = false;   // will be set if drift events created
    case.fixActual = false;      // no agent remediation in discovery-only cases
    case.verificationActual = false;
    case.testIntegrityActual = false;
    case.safeFailureActual = false;
    case.blockReason = null;

    // 4. If this is a remediation case (has breaking change), run the full cycle
    if (case.fixExpected && case.verificationExpected) {
      await runRemediationCycle(case);
    }

    // 5. Human-reviewed verdict would be set here after inspection
    // For now, mark as inconclusive until human review
    case.verdict = "inconclusive";
    case.reviewedBy = "";
    case.reviewedAt = new Date().toISOString();

    result.case = case;
    result.success = true;
    
  } catch (err: any) {
    result.error = err.message;
    case.blockReason = err.message;
    case.verdict = "blocked";
    case.reviewedBy = "harness";
    case.reviewedAt = new Date().toISOString();
    result.case = case;
  }

  result.runtimeMs = Date.now() - startMs;
  return result;
}

/**
 * Resets a repo to its base commit.
 */
async function resetRepoToCommit(repoPath: string, baseCommit: string): Promise<void> {
  await exec("git", ["checkout", baseCommit], { cwd: repoPath });
  // Clear any driftlock artifacts that might persist
  await exec("rm", ["-rf", ".driftlock"], { cwd: repoPath });
  // Ensure clean state
  await exec("git", ["clean", "-fd"], { cwd: repoPath });
}

/**
 * Runs the full remediation cycle for a case.
 * Includes: detection → investigation → remediation → verification → conformance.
 */
async function runRemediationCycle(case: EvaluationCase): Promise<void> {
  const repoPath = case.repoPath;
  
  // This is where the full DriftLock pipeline would run.
  // For now, we capture what we can and mark the case as needing human review.
  // 
  // The full cycle includes:
  // 1. Discovery (already done in runCase)
  // 2. Investigation (agent classifies as affected/potentially_affected/not_affected)
  // 3. Remediation (agent produces patch)
  // 4. Proof gates (red: base fails, green: fix passes, conformance: spec violations resolved)
  // 5. Test integrity check (assessTestIntegrity)
  // 6. Patch integrity check (run_meta.patchManifest verification)
  
  // Since the full agentic cycle requires external model calls and infrastructure,
  // we mark this as needing human review rather than producing deterministic results.
  // The harness captures the case for later human-reviewed verdict.
  
  // TODO: When the full pipeline is wired for local deterministic execution,
  // this function would run the actual agent/fixLoop and capture all gate results.
  
  // For now, mark as inconclusive with information about what would be captured:
  case.fixActual = false;  // no patch produced in this harness run
  case.verificationActual = false;
  case.testIntegrityActual = false;
  
  // If the case has blockReason from the infrastructure, capture it
  // (e.g., agent quota, missing executable, etc.)
}

// Export for use by the evaluation suite
export { runCase, resetRepoToCommit, runRemediationCycle };