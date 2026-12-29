import type { SourceFile } from '../types.ts';
import { matchPackage, matchText, matchUrl } from '../providers.ts';
import type { Contract, FieldExpectation } from './types.ts';

const BINDING =
  /\b(?:const|let|var)\s+(?:\{([^}]*)\}|([A-Za-z_$][\w$]*))(?:\s*:\s*[^=;]+)?\s*=\s*\(?\s*await\s+([^;]+);?/;
const PY_BINDING =
  /^\s*([A-Za-z_]\w*)\s*=\s*(?:await\s+)?(?:[A-Za-z_]\w*\.)+json\(\)/;
const PY_TOKEN = /\.\s*([A-Za-z_]\w*)|\[\s*['"]([^'"]+)['"]\s*\]|\[\s*(\d+)\s*\]/g;
const FROM_BINDING =
  /\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*([A-Za-z_$][\w$]*)\s*;/;
const INTERESTING =
  /\.json\s*\(|\bfetch\s*\(|\baxios\s*\.|\bgot\s*\(|\bky\s*\.|\brequest\s*\(/;
const ZOD_OBJECT = /z\.object\s*\(\s*\{/;
const URL_LITERAL = /https?:\/\/[^\s'"`<>)\]}]+/;
/** Known hosts written without a scheme, like `GITHUB_API_HOST = "api.github.com"`. */
const HOST_LITERAL = /(?<![\w.-])([a-z0-9-]+\.[a-z]{2,}(?:\.[a-z]{2,})?)(?![\w.-])/i;
const LOOKBACK_LINES = 20;

/** Members that never describe a response field. */
const NOISE = new Set([
  'length', 'then', 'catch', 'finally', 'json', 'toString', 'map', 'filter',
  'forEach', 'reduce', 'slice', 'split', 'join', 'find', 'includes', 'keys',
  'values', 'entries', 'hasOwnProperty', 'constructor', 'prototype',
  'items', 'update', 'pop', 'setdefault', 'clear', 'copy', 'decode', 'encode',
  'format', 'strip', 'lower', 'upper', 'startswith', 'endswith', 'append',
  'extend', 'sort', 'reverse', 'read', 'write', 'seek', 'close', 'send', 'get',
]);

interface Binding {
  name: string;
  line: number;
  fields: FieldExpectation[];
  hadDestructure: boolean;
}

/**
 * Records what one file expects from an API response: destructured keys,
 * properties read off a response binding, and zod schema fields. Pure and
 * line based, so it stays fast and testable without a parser.
 */
export function captureContracts(
  file: SourceFile,
  sdkNames: readonly string[],
): Contract[] {
  if (file.path.endsWith('.py')) return capturePython(file);

  const contracts: Contract[] = [];
  const bindings = readBindings(file, sdkNames);

  for (const binding of bindings) {
    collectAccesses(file, binding);
    if (binding.fields.length === 0) continue;
    const context = contextAbove(file, binding.line);
    contracts.push({
      file: file.path,
      line: binding.line,
      source: binding.hadDestructure ? 'destructure' : 'property-access',
      provider: context.provider,
      target: context.target,
      snippet: snippetOf(file.lines[binding.line - 1]),
      fields: binding.fields,
    });
  }

  contracts.push(...captureZod(file));
  return contracts;
}

/** Package names imported in this file that belong to a known provider. */
export function providerImports(file: SourceFile): string[] {
  const out: string[] = [];
  const re = /\b(?:from|import|require\s*\(|import\s*\()\s*['"]([^'"]+)['"]/g;
  for (const line of file.lines) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(line)) !== null) {
      const name = match[1];
      if (matchPackage(name)) out.push(name);
    }
  }
  return [...new Set(out)];
}

function readBindings(file: SourceFile, sdkNames: readonly string[]): Binding[] {
  const out: Binding[] = [];

  file.lines.forEach((line, i) => {
    const number = i + 1;

    const direct = line.match(BINDING);
    if (direct) {
      const fields = splitNames(direct[1] ?? '');
      const rhs = direct[3] ?? '';
      if (fields.length > 0 && isApiResult(rhs, sdkNames)) {
        out.push({
          name: '',
          line: number,
          fields: fields.map((path) => fieldExpectation(file, path, number)),
          hadDestructure: true,
        });
        return;
      }
      const name = direct[2];
      if (name && isApiResult(rhs, sdkNames)) {
        out.push({ name, line: number, fields: [], hadDestructure: false });
      }
      return;
    }

    // Stripe/webhook-style: const obj = event.data.object (no await). Only when provider context exists.
    const simple = line.match(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^;]+);?/);
    if (simple) {
      const name = simple[1];
      const rhs = simple[2];
      const looksLikePayload = /\.data\.object\b|\bevent\.data\b|\bpayload\.data\b|\bbody\.data\b/.test(rhs)
        || (sdkNames.length > 0 && /\b(?:event|payload|body|message|notification)\b/.test(rhs) && /\.object\b/.test(rhs));
      if (name && looksLikePayload && sdkNames.length > 0) {
        out.push({ name, line: number, fields: [], hadDestructure: false });
        return;
      }
    }

    const fromBinding = line.match(FROM_BINDING);
    if (!fromBinding) return;
    const target = out.find((binding) => binding.name === fromBinding[2]);
    if (!target) return;
    target.hadDestructure = true;
    for (const path of splitNames(fromBinding[1])) {
      target.fields.push(fieldExpectation(file, path, number));
    }
  });

  return out;
}

function collectAccesses(file: SourceFile, binding: Binding): void {
  if (!binding.name) return;
  const escaped = binding.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const chain = new RegExp(
    `\\b${escaped}((?:\\??\\.[A-Za-z_$][\\w$]*(?:\\[\\d+\\])?)+)`,
    'g',
  );

  file.lines.forEach((line, i) => {
    if (i + 1 < binding.line) return;
    chain.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = chain.exec(line)) !== null) {
      const segments = match[1]
        .split(/[?.]/)
        .filter((segment) => segment.length > 0);
      const after = line[match.index + match[0].length];
      if (after === '(') segments.pop();
      const head = segments[0];
      if (!head || NOISE.has(head) || segments.length === 0) continue;
      const path = segments.join('.');
      if (binding.fields.some((field) => field.path === path)) continue;
      binding.fields.push(fieldExpectation(file, path, i + 1));
    }
  });
}

function captureZod(file: SourceFile): Contract[] {
  const out: Contract[] = [];

  file.lines.forEach((line, i) => {
    if (!ZOD_OBJECT.test(line)) return;
    const fields = readZodEntries(file.lines, i);
    if (fields.length === 0) return;
    const context = contextAbove(file, i + 1);
    out.push({
      file: file.path,
      line: i + 1,
      source: 'zod',
      provider: context.provider,
      target: context.target,
      snippet: snippetOf(line),
      fields,
    });
  });

  return out;
}

/** Walks a multi line z.object literal, tracking nested object frames. */
function readZodEntries(
  lines: readonly string[],
  start: number,
): FieldExpectation[] {
  const entries: FieldExpectation[] = [];
  const stack: { key: string; depth: number }[] = [];
  let depth = braceDelta(lines[start]);

  for (let i = start + 1; i < lines.length && depth > 0; i += 1) {
    const text = lines[i];
    const entry = text.match(/^\s*([A-Za-z_$][\w$]*)\s*:\s*([^,]+?)\s*,?\s*$/);

    if (entry) {
      const key = entry[1];
      const value = entry[2];
      const path = prefixOf(stack) + key;
      if (ZOD_OBJECT.test(value)) {
        entries.push({ path, type: 'object', line: i + 1 });
        stack.push({ key, depth });
      } else {
        entries.push({ path, type: zodType(value), line: i + 1 });
      }
    }

    depth += braceDelta(text);
    while (stack.length > 0 && depth <= stack[stack.length - 1].depth) {
      stack.pop();
    }
  }

  return entries;
}

function braceDelta(line: string): number {
  let delta = 0;
  for (const char of line) {
    if (char === '{') delta += 1;
    if (char === '}') delta -= 1;
  }
  return delta;
}

function prefixOf(stack: readonly { key: string }[]): string {
  return stack.map((frame) => `${frame.key}.`).join('');
}

function zodType(value: string): string {
  const match = value.match(/^z\.(\w+)/);
  if (!match) return 'unknown';
  switch (match[1]) {
    case 'string':
    case 'enum':
    case 'literal':
      return 'string';
    case 'number':
    case 'int':
    case 'float':
    case 'decimal':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'array':
    case 'tuple':
      return 'array';
    case 'object':
    case 'record':
      return 'object';
    case 'null':
      return 'null';
    case 'date':
      return 'date';
    case 'union':
    case 'intersection':
      return 'union';
    case 'unknown':
    case 'any':
      return 'unknown';
    default:
      return 'unknown';
  }
}

function isApiResult(rhs: string, sdkNames: readonly string[]): boolean {
  if (INTERESTING.test(rhs)) return true;
  return sdkNames.some((name) => rhs.includes(shortName(name)));
}

function shortName(packageName: string): string {
  const plain = packageName.replace(/^@[^/]+\//, '');
  return plain.split('/')[0];
}

function splitNames(list: string): string[] {
  return list
    .split(',')
    .map((entry) => entry.split(/[:=]/)[0].trim())
    .filter((entry) => /^[A-Za-z_$][\w$]*$/.test(entry));
}

function contextAbove(
  file: SourceFile,
  line: number,
): { provider: string | null; target: string | null } {
  const start = Math.max(0, line - 1 - LOOKBACK_LINES);
  for (let i = line - 2; i >= start; i -= 1) {
    const text = file.lines[i];
    if (!text) continue;
    const url = text.match(URL_LITERAL)?.[0];
    if (url) return { provider: matchUrl(url)?.name ?? null, target: url };
    const host = HOST_LITERAL.exec(text)?.[1];
    const named = host ? matchUrl(`https://${host}`) : null;
    if (named) return { provider: named.name, target: host ?? null };
    const sdk = sdkOnLine(text);
    if (sdk) return { provider: matchPackage(sdk)?.name ?? null, target: sdk };
    if (IMPORT_LINE.test(text)) {
      const named = matchText(text);
      if (named) return { provider: named, target: text.trim() };
    }
  }
  return fileProvider(file);
}

const IMPORT_LINE = /^\s*(?:import|from)\s+/;

/**
 * Relative paths like `/chat/completions` carry no provider, and the base
 * URL often lives far above the call. Fall back to anything the file
 * itself names.
 */
function fileProvider(
  file: SourceFile,
): { provider: string | null; target: string | null } {
  for (const text of file.lines) {
    const url = text.match(URL_LITERAL)?.[0];
    if (url && matchUrl(url)) return { provider: matchUrl(url)?.name ?? null, target: url };
    const host = HOST_LITERAL.exec(text)?.[1];
    const namedHost = host ? matchUrl(`https://${host}`) : null;
    if (namedHost) return { provider: namedHost.name, target: host ?? null };
    if (IMPORT_LINE.test(text)) {
      const named = matchText(text);
      if (named) return { provider: named, target: text.trim() };
      const sdk = sdkOnLine(text);
      if (sdk) return { provider: matchPackage(sdk)?.name ?? null, target: sdk };
    }
  }
  return { provider: null, target: null };
}

function sdkOnLine(line: string): string | null {
  const importMatch = line.match(/\bfrom\s*['"]([^'"]+)['"]/);
  if (importMatch && matchPackage(importMatch[1])) return importMatch[1];
  return null;
}

function snippetOf(line: string | undefined): string {
  const trimmed = (line ?? '').trim();
  return trimmed.length > 160 ? `${trimmed.slice(0, 159)}…` : trimmed;
}

function fieldExpectation(file: SourceFile, path: string, line: number): FieldExpectation {
  return { path, type: 'unknown', line, snippet: snippetOf(file.lines[line - 1]) };
}

/**
 * Python side of the same idea: `data = response.json()` binds, then
 * `data["user"]["email"]` and `data.get("email")` name the fields.
 */
function capturePython(file: SourceFile): Contract[] {
  const out: Contract[] = [];

  file.lines.forEach((line, i) => {
    const match = line.match(PY_BINDING);
    if (!match) return;

    const binding = {
      name: match[1],
      line: i + 1,
      fields: [] as FieldExpectation[],
    };
    collectPythonAccesses(file, binding);
    if (binding.fields.length === 0) return;

    const context = contextAbove(file, binding.line);
    out.push({
      file: file.path,
      line: binding.line,
      source: 'property-access',
      provider: context.provider,
      target: context.target,
      snippet: snippetOf(line),
      fields: binding.fields,
    });
  });

  return out;
}

function collectPythonAccesses(
  file: SourceFile,
  binding: { name: string; line: number; fields: FieldExpectation[] },
): void {
  const escaped = binding.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const chain = new RegExp(
    `\\b${escaped}((?:\\s*(?:\\.[A-Za-z_]\\w*|\\[\\s*['"][^'"]+['"]\\s*\\]|\\[\\s*\\d+\\s*\\]))+)`,
    'g',
  );

  file.lines.forEach((line, i) => {
    if (i + 1 < binding.line) return;
    const normalized = line.replace(
      /\.\s*get\(\s*(['"])([^'"]+)\1[^)]*\)/g,
      '["$2"]',
    );
    chain.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = chain.exec(normalized)) !== null) {
      const path = pythonPath(match[1]);
      if (!path || binding.fields.some((field) => field.path === path)) continue;
      binding.fields.push(fieldExpectation(file, path, i + 1));
    }
  });
}

function pythonPath(raw: string): string | null {
  const tokens: string[] = [];
  PY_TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PY_TOKEN.exec(raw)) !== null) {
    tokens.push(match[1] ?? match[2] ?? match[3] ?? '');
  }
  if (tokens.length === 0) return null;
  if (NOISE.has(tokens[0])) return null;
  return tokens.filter((token) => token.length > 0).join('.');
}
