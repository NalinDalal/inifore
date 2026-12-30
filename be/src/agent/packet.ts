import type { Contract, Impact } from '../contract/types.ts';
import type { FixBrief, BriefTask } from './brief.ts';
import { buildBrief } from './brief.ts';
import { parseSpec, responseShapes } from '../observer/specDiff.ts';
import type { Flat } from '../observer/specDiff.ts';
import type { InvestigationDecision, NormalizedChangeEvent } from '../observer/types.ts';

export interface InvestigationHint {
  classification: InvestigationDecision['classification'];
  confidence: InvestigationDecision['confidence'];
  summary: string;
  impactedFiles: string[];
  citations: string[];
}

export interface SourceExcerpt {
  file: string;
  content: string;
  truncated: boolean;
}

export interface TestExcerpt {
  file: string;
  content: string;
  titles: string[];
}

export interface AcceptanceCriterion {
  id: string;
  required: boolean;
  text: string;
  check: string;
}

export interface FixPacket {
  repo: string;
  generatedAt: string;
  testCommand: string;
  brief: FixBrief;
  impacts: Impact[];
  sourceFiles: SourceExcerpt[];
  testFiles: TestExcerpt[];
  contracts: Contract[];
  representativeFixture: Record<string, unknown> | null;
  acceptanceCriteria: AcceptanceCriterion[];
  investigation: InvestigationHint | null;
  event: NormalizedChangeEvent | null;
}

const MAX_SOURCE_LINES = 300;
const CONTEXT_RADIUS = 40;

export function buildPacket(input: {
  repo: string;
  testCommand: string;
  impacts: readonly Impact[];
  contracts: readonly Contract[];
  bodies: Readonly<Record<string, string>>;
  sourceFiles: readonly { file: string; content: string }[];
  testFiles: readonly { file: string; content: string }[];
  now?: () => string;
  investigation?: InvestigationHint | null;
  event?: NormalizedChangeEvent | null;
}): FixPacket {
  const brief = buildBrief(input.impacts, input.bodies);
  const sourceFiles = input.sourceFiles.map((file) => excerptSource(file.file, file.content, input.impacts));
  const testFiles = input.testFiles.map((file) => ({
    file: file.file,
    content: file.content,
    titles: extractTestTitles(file.content),
  }));
  const representativeFixture = fixtureFromBrief(brief, input.bodies);
  const acceptanceCriteria = buildCriteria(testFiles, input.testCommand);
  return {
    repo: input.repo,
    generatedAt: (input.now ?? (() => new Date().toISOString()))(),
    testCommand: input.testCommand,
    brief,
    impacts: [...input.impacts],
    sourceFiles,
    testFiles,
    contracts: [...input.contracts],
    representativeFixture,
    acceptanceCriteria,
    investigation: input.investigation ?? null,
    event: input.event ?? null,
  };
}

function excerptSource(
  file: string,
  content: string,
  impacts: readonly Impact[],
): SourceExcerpt {
  const lines = content.split('\n');
  if (lines.length <= MAX_SOURCE_LINES) {
    return { file, content, truncated: false };
  }
  const hitLines = impacts
    .filter((impact) => impact.contract.file === file)
    .map((impact) => impact.field.line);
  if (hitLines.length === 0) {
    return { file, content: lines.slice(0, MAX_SOURCE_LINES).join('\n'), truncated: true };
  }
  const keep = new Set<number>();
  for (const line of hitLines) {
    const start = Math.max(1, line - CONTEXT_RADIUS);
    const end = Math.min(lines.length, line + CONTEXT_RADIUS);
    for (let i = start; i <= end; i += 1) keep.add(i);
  }
  const out: string[] = [];
  let last = 0;
  for (let i = 1; i <= lines.length; i += 1) {
    if (!keep.has(i)) continue;
    if (last && i > last + 1) out.push('/* ... truncated ... */');
    out.push(lines[i - 1]);
    last = i;
  }
  return { file, content: out.join('\n'), truncated: true };
}

/** Extracts test titles from common JS/TS test runners (best-effort, deterministic). */
export function extractTestTitles(content: string): string[] {
  const out: string[] = [];
  const re = /\b(?:it|test)\s*\(\s*(["'`])((?:\\.|(?!\1)[\s\S])*?)\1/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    const title = match[2].trim();
    if (title) out.push(title);
  }
  return out;
}

function fixtureFromBrief(
  brief: FixBrief,
  bodies: Readonly<Record<string, string>>,
): Record<string, unknown> | null {
  const task = brief.tasks.find((item) => item.newType === 'object' && item.newProperties.length > 0);
  if (!task) return null;
  const change = task.changes.find((item) => item.endpoint);
  if (!change || !change.endpoint) return null;
  const doc = parseSpec(bodies[change.source] ?? '');
  if (!doc) return null;
  const shapes = responseShapes(doc, change.endpoint);
  const shape = shapes[change.eventPath];
  if (!shape) return null;
  return sampleObject(task, shapes, change.eventPath);
}

function sampleObject(
  task: BriefTask,
  shapes: Readonly<Record<string, Flat>>,
  eventPath: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const prop of task.newProperties) {
    const key = `${eventPath}.${prop.name}`;
    out[prop.name] = sampleByType(prop.type, shapes[key]);
  }
  return out;
}

function sampleByType(type: string, _flat: Flat | undefined): unknown {
  switch (type) {
    case 'number':
    case 'integer':
      return 0;
    case 'string':
      return 'value';
    case 'boolean':
      return true;
    case 'array':
      return [];
    case 'object':
      return {};
    case 'null':
      return null;
    default:
      return 'value';
  }
}

function buildCriteria(testFiles: readonly TestExcerpt[], testCommand: string): AcceptanceCriterion[] {
  const existing = testFiles.flatMap((file) => file.titles.map((title) => `${file.file}: ${title}`));
  const existingList = existing.length > 0
    ? existing.map((title) => `- ${title}`).join('\n')
    : '- (none found)';
  return [
    {
      id: 'A1',
      required: true,
      text: `The test suite passes: \`${testCommand}\` exits 0.`,
      check: 'run tests (green gate)',
    },
    {
      id: 'A2',
      required: true,
      text: 'Every pre-existing test title is still present (do not delete or weaken existing tests).',
      check: 'test-title integrity against baseline',
    },
    {
      id: 'A3',
      required: true,
      text: 'At least one test exercises the new API shape described in this packet (a discriminating test that would fail on the old code).',
      check: 'red gate fails on base + green gate passes on fix',
    },
    {
      id: 'A4',
      required: true,
      text: 'The proof gates pass: red (base fails), green (fix passes), conformance (no invented fields).',
      check: 'node src/prove.ts --base <rev>',
    },
    {
      id: 'A5',
      required: true,
      text: 'The patch reads only fields that exist in the new spec/shape; no invented properties.',
      check: 'conformance gate',
    },
    {
      id: 'A6',
      required: false,
      text: 'Changes are limited to impacted source files and tests; any other change is listed for human review.',
      check: 'changed-files report (review only)',
    },
    {
      id: 'A7',
      required: true,
      text: `Pre-existing tests (must remain):\n${existingList}`,
      check: 'integrity checklist',
    },
  ];
}

export function renderPacket(packet: FixPacket): string {
  const lines: string[] = [];
  lines.push('# Inifore Fix Packet');
  lines.push('');
  lines.push('This packet is the deterministic evidence for one verified API drift. Your job is to fix the affected code so every required acceptance criterion passes.');
  lines.push('');
  lines.push('## Context');
  lines.push(`- Repo: ${packet.repo}`);
  lines.push(`- Generated: ${packet.generatedAt}`);
  lines.push(`- Test command: \`${packet.testCommand}\``);
  lines.push('');
  lines.push('## Mission');
  lines.push('1. Investigate the affected code and tests.');
  lines.push('2. Determine the minimal correct fix for the API shape change.');
  lines.push('3. Edit the source code. Add/update tests if needed so the new shape is covered (do not delete or weaken existing tests).');
  lines.push(`4. Run \`${packet.testCommand}\` until it passes.`);
  lines.push('5. Do not invent fields that are not present in the new spec/shape.');
  lines.push('');
  lines.push('## Acceptance criteria (verification before implementation)');
  for (const criterion of packet.acceptanceCriteria) {
    const tag = criterion.required ? 'REQUIRED' : 'REVIEW';
    lines.push(`- [${criterion.id}] (${tag}) ${criterion.text}`);
    lines.push(`  - check: ${criterion.check}`);
  }
  lines.push('');
  if (packet.investigation) {
    lines.push('## Agent investigation (evidence-backed localization)');
    lines.push(`- classification: ${packet.investigation.classification}`);
    lines.push(`- confidence: ${packet.investigation.confidence}`);
    lines.push(`- summary: ${packet.investigation.summary}`);
    if (packet.investigation.impactedFiles.length > 0) {
      lines.push('- impacted files:');
      for (const file of packet.investigation.impactedFiles) lines.push(`  - ${file}`);
    }
    if (packet.investigation.citations.length > 0) {
      lines.push('- citations:');
      for (const c of packet.investigation.citations) lines.push(`  - ${c}`);
    }
    lines.push('');
  }
  if (packet.event) {
    lines.push('## Provider change evidence');
    lines.push(`- provider: ${packet.event.provider}`);
    lines.push(`- source: ${packet.event.sourceKind} ${packet.event.sourceId}`);
    lines.push(`- summary: ${packet.event.summary}`);
    lines.push(`- detected: ${packet.event.detectedAt}`);
    for (const c of packet.event.citations.slice(0, 12)) lines.push(`- citation: ${c}`);
    for (const d of packet.event.drift.slice(0, 20)) {
      lines.push(`- drift: [${d.kind}] ${d.category} ${d.path} (${d.before ?? 'none'} -> ${d.after ?? 'none'}) ${d.detail}`);
    }
    lines.push('');
  }
  lines.push('## Drift / impacts');
  if (packet.brief.tasks.length === 0) {
    lines.push('No deterministic contract-to-diff impacts were matched. Use the investigation evidence above and inspect the repository to localize the real affected code.');
    lines.push('');
  } else {
    for (const task of packet.brief.tasks) {
      const who = task.provider ? ` (${task.provider})` : '';
      lines.push(`### ${task.file}:${task.line} reads .${task.reads} [${task.confidence}]${who}`);
      lines.push(`- new type: ${task.newType ?? 'gone'}`);
      for (const prop of task.newProperties) lines.push(`- new property: .${prop.name}: ${prop.type}`);
      for (const change of task.changes) {
        const delta = `[${change.before ?? 'none'} -> ${change.after ?? 'none'}]`;
        lines.push(`- ${change.kind.toUpperCase()} ${change.eventPath} ${delta} — ${change.detail}`);
      }
      lines.push('');
    }
  }
  if (packet.representativeFixture) {
    lines.push('## Representative new-shape fixture (from spec)');
    lines.push('```json');
    lines.push(JSON.stringify(packet.representativeFixture, null, 2));
    lines.push('```');
    lines.push('');
  }
  lines.push('## Affected source files');
  for (const file of packet.sourceFiles) {
    lines.push(`### ${file.file}${file.truncated ? ' (truncated)' : ''}`);
    lines.push('```');
    lines.push(file.content);
    lines.push('```');
    lines.push('');
  }
  lines.push('## Existing tests');
  for (const file of packet.testFiles) {
    lines.push(`### ${file.file}`);
    if (file.titles.length > 0) {
      lines.push('Test titles:');
      for (const title of file.titles) lines.push(`- ${title}`);
    }
    lines.push('```');
    lines.push(file.content);
    lines.push('```');
    lines.push('');
  }
  lines.push('## Contracts (what the code reads)');
  if (packet.contracts.length === 0) {
    lines.push('- (none captured)');
  } else {
    for (const contract of packet.contracts) {
      const fields = contract.fields.map((field) => `${field.path}:${field.line}`).join(', ');
      lines.push(`- ${contract.file}:${contract.line} provider=${contract.provider ?? 'unknown'} fields=[${fields}]`);
    }
  }
  lines.push('');
  lines.push('## Report back');
  lines.push('When done, leave the fixed code and tests in the working tree. Inifore will run the independent verification gates.');
  return lines.join('\n');
}
