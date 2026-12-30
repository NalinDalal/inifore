// Minimal unified-diff generator for apply_patch results (LCS-based,
// context 3). Capped input size; falls back to delete-all/add-all hunks.

const MAX_DIFF_LINES = 2000;

function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  // A trailing newline produces a final '' element; drop it and remember.
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

interface Op { kind: ' ' | '-' | '+'; text: string }

function diffOps(before: string[], after: string[]): Op[] {
  if (before.length + after.length > MAX_DIFF_LINES) {
    return [
      ...before.map((text) => ({ kind: '-' as const, text })),
      ...after.map((text) => ({ kind: '+' as const, text })),
    ];
  }
  const n = before.length;
  const m = after.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      const row = dp[i] as number[];
      const next = dp[i + 1] as number[];
      row[j] = before[i] === after[j] ? (next[j + 1] as number) + 1 : Math.max(next[j] as number, row[j + 1] as number);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) { ops.push({ kind: ' ', text: before[i] as string }); i += 1; j += 1; }
    else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) { ops.push({ kind: '-', text: before[i] as string }); i += 1; }
    else { ops.push({ kind: '+', text: after[j] as string }); j += 1; }
  }
  while (i < n) { ops.push({ kind: '-', text: before[i] as string }); i += 1; }
  while (j < m) { ops.push({ kind: '+', text: after[j] as string }); j += 1; }
  return ops;
}

export function unifiedDiff(path: string, beforeText: string, afterText: string, context = 3): string {
  if (beforeText === afterText) return '';
  const before = splitLines(beforeText);
  const after = splitLines(afterText);
  const ops = diffOps(before, after);

  // Prefix line numbers (1-based) for each op.
  const beforeNo: number[] = [];
  const afterNo: number[] = [];
  let b = 0;
  let a = 0;
  for (const op of ops) {
    beforeNo.push(op.kind === '+' ? b : b + 1);
    afterNo.push(op.kind === '-' ? a : a + 1);
    if (op.kind !== '+') b += 1;
    if (op.kind !== '-') a += 1;
  }

  const changedIdx = ops.map((op, idx) => (op.kind === ' ' ? -1 : idx)).filter((idx) => idx >= 0);
  if (changedIdx.length === 0) return '';
  const first = changedIdx[0] as number;
  const last = changedIdx[changedIdx.length - 1] as number;
  const start = Math.max(0, first - context);
  const end = Math.min(ops.length - 1, last + context);

  let beforeCount = 0;
  let afterCount = 0;
  for (let k = start; k <= end; k += 1) {
    const kind = (ops[k] as Op).kind;
    if (kind !== '+') beforeCount += 1;
    if (kind !== '-') afterCount += 1;
  }
  const beforeStart = beforeCount === 0 ? (beforeNo[start] ?? 0) : (beforeNo[start] ?? 1);
  const afterStart = afterCount === 0 ? (afterNo[start] ?? 0) : (afterNo[start] ?? 1);

  const out: string[] = [
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${beforeStart},${beforeCount} +${afterStart},${afterCount} @@`,
  ];
  for (let k = start; k <= end; k += 1) {
    const op = ops[k] as Op;
    out.push(`${op.kind}${op.text}`);
  }
  if (beforeText.length > 0 && !beforeText.endsWith('\n')) out.push('\\ No newline at end of file (before)');
  if (afterText.length > 0 && !afterText.endsWith('\n')) out.push('\\ No newline at end of file (after)');
  return out.join('\n');
}
