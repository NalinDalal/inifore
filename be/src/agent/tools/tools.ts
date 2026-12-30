// The controlled tool set (six): read_file, search_repo, apply_patch,
// git_diff, run_tests, run_gates. Reads are parallel-safe; writes, tests
// and gates are sequential barriers. None of these can mark a run proven —
// run_gates only returns the proof engine's report.

import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { walk } from '../../walk.ts';
import { redactSecrets } from '../../security/redact.ts';
import { runCommandCapture, runGates } from '../gateRun.ts';
import { confinePath, assertWriteAllowed } from './policy.ts';
import { unifiedDiff } from './diff.ts';
import { ToolError } from './types.ts';
import type { ToolContext, ToolDef } from './types.ts';

const exec = promisify(execFile);
const MAX_PATCH_BYTES = 2 * 1024 * 1024;

function reqString(input: Record<string, unknown>, key: string): string {
  const v = input[key];
  if (typeof v !== 'string' || v.length === 0) throw new ToolError('validation', `field ${key} must be a non-empty string`);
  return v;
}
function optString(input: Record<string, unknown>, key: string): string | undefined {
  const v = input[key];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}
function optBool(input: Record<string, unknown>, key: string): boolean {
  return input[key] === true;
}
function optInt(input: Record<string, unknown>, key: string, fallback: number): number {
  const v = input[key];
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : fallback;
}
function optStringArr(input: Record<string, unknown>, key: string): string[] {
  const v = input[key];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}
function policyOf(ctx: ToolContext) {
  if (!ctx.policyResolved) throw new ToolError('policy', 'tool policy was not resolved');
  return ctx.policyResolved;
}

export const readFileTool: ToolDef = {
  name: 'read_file',
  description: 'Read a file or list a directory inside the repo. Text lines are prefixed with 1-based line numbers; use offset/limit for large files.',
  sideEffect: 'read',
  concurrency: 'parallel',
  input: {
    fields: {
      path: { type: 'string', required: true, description: 'Repo-relative file or directory path' },
      offset: { type: 'number', integer: true, min: 1, description: 'First line to return (1-based)' },
      limit: { type: 'number', integer: true, min: 1, max: 2000, description: 'Max lines (default 1000, capped 2000)' },
    },
  },
  async execute(ctx, input) {
    const policy = policyOf(ctx);
    const p = reqString(input, 'path');
    const { abs, rel } = await confinePath(policy.repoReal, p, { write: false });
    let info;
    try {
      info = await stat(abs);
    } catch {
      throw new ToolError('not_found', `file not found: ${p}`);
    }
    if (info.isDirectory()) {
      const entries = (await readdir(abs, { withFileTypes: true }))
        .map((e) => ({ name: e.name, type: e.isDirectory() ? 'directory' : 'file' }))
        .sort((x, y) => x.name.localeCompare(y.name));
      return {
        output: entries.map((e) => (e.type === 'directory' ? `${e.name}/` : e.name)).join('\n') || '(empty directory)',
        data: { path: rel, kind: 'directory', entries },
      };
    }
    if (info.size > policy.maxReadBytes) {
      throw new ToolError('policy', `file too large to read (${info.size} bytes > ${policy.maxReadBytes}): ${p}`);
    }
    const content = await readFile(abs, 'utf8');
    if (content.includes('\0')) {
      throw new ToolError('tool_error', `binary file cannot be read as text: ${p}`);
    }
    const lines = content.split('\n');
    const offset = Math.max(1, optInt(input, 'offset', 1));
    const limit = Math.min(2000, optInt(input, 'limit', 1000));
    const slice = lines.slice(offset - 1, offset - 1 + limit);
    const numbered = slice.map((text, i) => ({ line: offset + i, text: redactSecrets(text) }));
    return {
      output: numbered.map((l) => `${l.line}: ${l.text}`).join('\n'),
      data: { path: rel, kind: 'file', totalLines: lines.length, offset, limit, lines: numbered },
    };
  },
};

export const searchRepoTool: ToolDef = {
  name: 'search_repo',
  description: 'Search repo text files for a literal string (or regex with regex:true). Returns file:line matches.',
  sideEffect: 'read',
  concurrency: 'parallel',
  input: {
    fields: {
      query: { type: 'string', required: true, description: 'Text (or regex) to search for' },
      regex: { type: 'boolean', description: 'Treat query as a regular expression' },
      paths: { type: 'string[]', description: 'Restrict to these repo-relative files/directories' },
      maxResults: { type: 'number', integer: true, min: 1, max: 500 },
    },
  },
  async execute(ctx, input) {
    const policy = policyOf(ctx);
    const query = reqString(input, 'query');
    let pattern: RegExp | null = null;
    if (optBool(input, 'regex')) {
      try {
        pattern = new RegExp(query);
      } catch (e) {
        throw new ToolError('invalid_regex', `invalid regex: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const prefixes: string[] = [];
    for (const p of optStringArr(input, 'paths')) {
      const { rel } = await confinePath(policy.repoReal, p, { write: false });
      prefixes.push(rel);
    }
    const cap = Math.min(policy.maxSearchResults, optInt(input, 'maxResults', policy.maxSearchResults));
    const matches: { file: string; line: number; text: string }[] = [];
    let truncated = false;
    outer: for (const file of await walk(ctx.repo)) {
      if (prefixes.length > 0 && !prefixes.some((pre) => file.path === pre || file.path.startsWith(`${pre}/`))) continue;
      const lines = file.content.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const hit = pattern ? pattern.test(lines[i] as string) : (lines[i] as string).includes(query);
        if (!hit) continue;
        if (matches.length >= cap) { truncated = true; break outer; }
        const text = redactSecrets((lines[i] as string).trimEnd());
        matches.push({ file: file.path, line: i + 1, text: text.length > 240 ? `${text.slice(0, 240)}…` : text });
      }
    }
    return {
      output: matches.length === 0 ? 'no matches' : matches.map((m) => `${m.file}:${m.line}: ${m.text}`).join('\n'),
      data: { matches, total: matches.length, truncated },
    };
  },
};

export const applyPatchTool: ToolDef = {
  name: 'apply_patch',
  description: 'Exact-string edit (OpenCode edit semantics): replace oldString with newString in one repo file. Defaults to exactly-one occurrence; set replaceAll for all. Returns the unified diff.',
  sideEffect: 'write',
  concurrency: 'sequential',
  input: {
    fields: {
      path: { type: 'string', required: true, description: 'Repo-relative file to edit' },
      oldString: { type: 'string', required: true, description: 'Exact text to find and replace' },
      newString: { type: 'string', required: true, description: 'Replacement text (must differ from oldString)' },
      replaceAll: { type: 'boolean', description: 'Replace every occurrence (default: exactly one required)' },
    },
  },
  async execute(ctx, input) {
    const policy = policyOf(ctx);
    const p = reqString(input, 'path');
    const oldString = input['oldString'];
    const newString = input['newString'];
    if (typeof oldString !== 'string' || oldString.length === 0) throw new ToolError('validation', 'field oldString must be a non-empty string');
    if (typeof newString !== 'string') throw new ToolError('validation', 'field newString must be a string');
    if (oldString === newString) throw new ToolError('validation', 'newString must differ from oldString');
    const { abs, rel } = await confinePath(policy.repoReal, p, { write: true });
    assertWriteAllowed(policy, rel, p);

    let before: string;
    try {
      const info = await stat(abs);
      if (info.size > MAX_PATCH_BYTES) throw new ToolError('policy', `file too large to patch: ${p}`);
      before = await readFile(abs, 'utf8');
    } catch (error) {
      if (error instanceof ToolError) throw error;
      throw new ToolError('not_found', `file not found: ${p}`);
    }

    const replaceAll = optBool(input, 'replaceAll');
    const apply = (haystack: string, needle: string, replacement: string): { text: string; count: number } => {
      let count = 0;
      let idx = haystack.indexOf(needle);
      if (idx === -1) return { text: haystack, count: 0 };
      let out = '';
      let pos = 0;
      while (idx !== -1) {
        count += 1;
        if (!replaceAll && count > 1) break;
        out += haystack.slice(pos, idx) + replacement;
        pos = idx + needle.length;
        idx = haystack.indexOf(needle, pos);
      }
      if (!replaceAll && count > 1) return { text: haystack, count };
      out += haystack.slice(pos);
      return { text: out, count };
    };

    let result = apply(before, oldString, newString);
    if (result.count === 0 && before.includes('\r\n')) {
      const toCrlf = (s: string) => s.replace(/\r?\n/g, '\r\n');
      result = apply(before, toCrlf(oldString), toCrlf(newString));
    }
    if (result.count === 0) {
      throw new ToolError('not_found', `oldString not found in ${p}`);
    }
    if (!replaceAll && result.count > 1) {
      throw new ToolError('ambiguous', `oldString occurs ${result.count} times in ${p}; set replaceAll or give more context`);
    }
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, result.text, 'utf8');
    const diff = unifiedDiff(rel, before, result.text);
    return {
      output: diff || '(no textual diff)',
      data: { path: rel, replacements: result.count, diff },
    };
  },
};

export const gitDiffTool: ToolDef = {
  name: 'git_diff',
  description: 'Show the working-tree diff (optionally against a base revision or only staged changes) plus changed file names.',
  sideEffect: 'read',
  concurrency: 'parallel',
  input: {
    fields: {
      base: { type: 'string', description: 'Base revision to diff against (default HEAD)' },
      paths: { type: 'string[]', description: 'Restrict to these repo-relative paths' },
      staged: { type: 'boolean', description: 'Diff staged changes instead of working tree' },
    },
  },
  async execute(ctx, input) {
    const policy = policyOf(ctx);
    const base = optString(input, 'base');
    if (base && (base.startsWith('-') || base.includes('..') || /[\s;|&$`"'\\]/.test(base))) {
      throw new ToolError('validation', `invalid base revision: ${base}`);
    }
    const relPaths: string[] = [];
    for (const p of optStringArr(input, 'paths')) {
      relPaths.push((await confinePath(policy.repoReal, p, { write: false })).rel);
    }
    const git = async (args: string[]): Promise<string> => {
      try {
        const { stdout } = await exec('git', args, { cwd: ctx.repo, maxBuffer: 16 * 1024 * 1024 });
        return stdout;
      } catch {
        throw new ToolError('not_git', 'not a git repository (or git unavailable)');
      }
    };
    const staged = optBool(input, 'staged');
    const diffArgs = ['diff', '--no-color'];
    if (staged) diffArgs.push('--cached');
    else if (base) diffArgs.push(base);
    if (relPaths.length > 0) diffArgs.push('--', ...relPaths);
    const diff = await git(diffArgs);
    const statusOut = await git(['status', '--porcelain', '--untracked-files=normal', ...(relPaths.length > 0 ? ['--', ...relPaths] : [])]);
    const changedFiles = statusOut.split('\n').map((l) => l.slice(3).trim()).filter(Boolean);
    return {
      output: diff.trim() === '' ? '(no diff)' : diff,
      data: { diff, changedFiles, base: staged ? 'staged' : (base ?? 'HEAD') },
    };
  },
};

export const runTestsTool: ToolDef = {
  name: 'run_tests',
  description: 'Run the configured test command (the only command this tool may execute). Reports exit code; test pass/fail is data, not proof.',
  sideEffect: 'execute',
  concurrency: 'sequential',
  input: {
    fields: {
      command: { type: 'string', description: 'Optional; if given must equal the configured test command' },
      timeoutMs: { type: 'number', integer: true, min: 1 },
    },
  },
  async execute(ctx, input) {
    const command = optString(input, 'command');
    if (command !== undefined && command !== ctx.testCommand) {
      throw new ToolError('policy', 'run_tests may only run the configured test command');
    }
    const timeoutMs = optInt(input, 'timeoutMs', ctx.timeoutMs ?? 10 * 60 * 1000);
    const res = await runCommandCapture(ctx.repo, ctx.testCommand, {
      timeoutMs,
      maxOutput: 16000,
      signal: ctx.signal,
    });
    return {
      output: res.output,
      timedOut: res.timedOut,
      cancelled: res.error === 'cancelled',
      data: { exitCode: res.exitCode, passed: res.exitCode === 0, timedOut: res.timedOut, durationMs: res.durationMs, error: res.error },
    };
  },
};

export const runGatesTool: ToolDef = {
  name: 'run_gates',
  description: 'Invoke the independent proof gates (red/green/conformance). Returns the proof report only — it never marks a run proven.',
  sideEffect: 'execute',
  concurrency: 'sequential',
  input: {
    fields: {
      targetFiles: { type: 'string[]', description: 'Optional repo-relative source files for the red gate (defaults to run context)' },
    },
  },
  async execute(ctx, input) {
    if (!ctx.gates) {
      throw new ToolError('policy', 'run_gates requires gate context (base/impacts) from the run');
    }
    const policy = policyOf(ctx);
    let targetFiles = ctx.gates.targetFiles;
    const requested = optStringArr(input, 'targetFiles');
    if (requested.length > 0) {
      const rels: string[] = [];
      for (const p of requested) {
        rels.push((await confinePath(policy.repoReal, p, { write: false })).rel);
      }
      targetFiles = rels;
    }
    const result = await runGates({
      repo: ctx.repo,
      base: ctx.gates.base,
      test: ctx.testCommand,
      impacts: ctx.gates.impacts,
      bodies: ctx.gates.bodies,
      quiet: ctx.quiet,
      targetFiles,
    });
    if (!result.ok) {
      throw new ToolError('tool_error', `proof could not run: ${result.error}`);
    }
    const proof = result.report;
    return {
      output: proof.gates.map((g) => `${g.passed ? 'PASS' : 'FAIL'} ${g.name}: ${g.detail}`).join('\n'),
      data: {
        proof,
        note: 'Proof report only; run completion is decided by the proof engine (buildReport), not by this tool.',
      },
    };
  },
};

export const DEFAULT_TOOLS: readonly ToolDef[] = [
  readFileTool,
  searchRepoTool,
  applyPatchTool,
  gitDiffTool,
  runTestsTool,
  runGatesTool,
];
