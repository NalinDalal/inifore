/**                                                                                                                                                                        
 * Evidence detail view for DriftLock remediation results.                                                                                                                  
 *                                                                                                                                                                        
 * Shows the complete evidence behind a proven or not_proven result, including:                                                                                              
 * - Detected drift event                                                                                                                                                   
 * - Investigation classification and impacted files                                                                                                                         *  - Remediation patch (changed files, diff)                                                                                                                             
 * - Proof gate results (red, green, conformance)                                                                                                                           
 * - Test integrity status                                                                                                                                                   
 * - Patch integrity manifest                                                                                                                                               
 * - Run metadata (agent, timeout, round information)                                                                                                                        */
                                                                                                                                                                         
export function evidenceDetailHtml(driftId: string, investigation: any, remediation: any, pullRequest: any = null): string {
  const investigationStatus = investigation?.status ?? 'unknown';
  const remediationStatus = remediation?.status ?? 'unknown';
  const isProven = remediationStatus === 'proven';
  const report = remediation?.report ? JSON.parse(remediation.report) : null;
  const runMeta = remediation?.run_meta ? JSON.parse(remediation.run_meta) : null;
  const patchManifest = remediation?.patchManifest ? JSON.parse(remediation.patchManifest) : null;
  const gates = report?.proof?.gates ?? [];
  const changedFiles = remediation?.changed_files ?? [];
  const diff = remediation?.diff ?? '';
  
  // Build gate HTML
  const gateHtml = gates.map((gate: any) => {
    const passed = gate.passed ?? false;
    const name = gate.name ?? 'unknown';
    return `<div class="gate ${passed ? 'pass' : 'fail'}">
                <span class="gate-name">${name}</span>
                <span class="gate-status ${passed ? 'ok' : 'warn'}">${passed ? 'PASS' : 'FAIL'}</span>
              </div>`;
  }).join('');
  
  // Build changed files HTML
  const filesHtml = changedFiles.map((file: string) => `<div class="changed-file">• ${file}</div>`).join('') || '<div class="changed-file">(none)</div>';
  
  // Build run metadata HTML
  const metaHtml = runMeta ? `
    <div class="run-meta">
      <h4>Run Metadata</h4>
      <p><strong>Agent:</strong> ${runMeta.agentCmd || 'not configured'}</p>
      <p><strong>Base Commit:</strong> ${runMeta.baseCommit || 'not set'}</p>
      <p><strong>Max Rounds:</strong> ${runMeta.maxRounds || 'not set'}</p>
      <p><strong>Timeout (ms):</strong> ${runMeta.timeoutMs || 'not set'}</p>
    </div>` : '';
  
  // Build patch manifest HTML
  const manifestHtml = patchManifest ? `
    <div class="patch-manifest">
      <h4>Patch Integrity Manifest</h4>
      <p><strong>Base Commit:</strong> ${patchManifest.baseCommit}</p>
      <p><strong>Changed Files:</strong> ${patchManifest.changedFiles?.length || 0}</p>
      <p><strong>Patch Digest:</strong> ${patchManifest.patchDigest?.substring(0, 16) + '...'}</p>
      <p><strong>Patch Length:</strong> ${patchManifest.patchLength || 0} bytes</p>
      ${patchManifest.fileHashes ? `<p><strong>File Hashes:</strong> ${Object.keys(patchManifest.fileHashes).length} files hashed</p>` : ''}
    </div>` : '';
  
  // Build approval history HTML (if PR exists)
  const approvalHtml = pullRequest ? `
    <div class="approval-history">
      <h4>Approval History</h4>
      <p>${pullRequest.state === 'open' ? 'Pull request is open, awaiting review' : 'Pull request ' + (pullRequest.state === 'merged' ? 'merged' : 'closed')}</p>
    </div>` : '<div class="approval-history">• No pull request created</div>';
  
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>DriftLock Evidence - Drift ID: ${driftId}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 800px; margin: 0 auto; padding: 20px; line-height: 1.6; }
    .proven { color: #28a745; font-weight: bold; }
    .not-proven { color: #dc3545; font-weight: bold; }
    .h1 { font-size: 24px; margin-bottom: 10px; }
    .h2 { font-size: 18px; margin-top: 20px; margin-bottom: 10px; }
    .gate { display: inline-block; margin-right: 10px; margin-bottom: 5px; }
    .gate.pass { background-color: #d4edda; color: #155724; padding: 3px 6px; border-radius: 3px; font-size: 12px; }
    .gate.fail { background-color: #f8d7da; color: #721c24; padding: 3px 6px; border-radius: 3px; font-size: 12px; }
    .changed-file { margin: 2px 0; font-family: monospace; font-size: 14px; }
    .run-meta, .patch-manifest, .approval-history { margin: 20px 0; padding: 15px; background: #f8f9fa; border-radius: 4px; }
    code { background: #e9ecef; padding: 2px 4px; border-radius: 3px; font-family: monospace; font-size: 12px; }
    .diff-preview { white-space: pre-wrap; background: #e9ecef; padding: 15px; border-radius: 4px; margin: 10px 0; max-height: 300px; overflow: auto; }
  </style>
</head>
<body>
  <h1>DriftLock Evidence</h1>
  <div class="${isProven ? 'proven' : 'not-proven'}">
    <span>${isProven ? 'Proven' : 'Not Proven'}</span>
    <span class="drift-id">Drift ID: ${driftId}</span>
  </div>
  
  <h2>Investigation</h2>
  <p><strong>Classification:</strong> ${investigationStatus}</p>
  <p><strong>Impacted Files:</strong> ${investigation?.impacted_files?.length > 0 ? investigation.impacted_files.join(', ') : '(none)'}</p>
  <p><strong>Confidence:</strong> ${investigation?.confidence || 'not set'}</p>
  <p><strong>Decision:</strong> ${investigation?.decision || 'not set'}</p>
  
  <h2>Remediation</h2>
  <p><strong>Status:</strong> ${remediationStatus === 'proven' ? 'Proven' : 'Not Proven'}</p>
  <p><strong>Gate Results:</strong></p>
  ${gateHtml}
  <p><strong>Changed Files:</strong> ${changedFiles.length} files</p>
  <details class="diff-preview">
    <summary>View Diff</summary>
    <code>${diff.substring(0, 5000}${diff.length > 5000 ? '...' : '')}</code>
  </details>
  
  ${metaHtml}
  ${manifestHtml}
  ${approvalHtml}
  
  <hr>
  <p><small>Generated by DriftLock on ${new Date().toISOString()}</small></p>
</body>
</html>`;
}