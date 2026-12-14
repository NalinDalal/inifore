import type { Impact } from '../contract/types.ts';
import type { DriftKind } from '../observer/types.ts';
import { parseSpec, responseShapes } from '../observer/specDiff.ts';

export interface BriefChange {
  kind: DriftKind;
  source: string;
  endpoint: string | null;
  eventPath: string;
  before: string | null;
  after: string | null;
  detail: string;
}

export interface BriefProperty {
  name: string;
  type: string;
}

export interface BriefTask {
  file: string;
  line: number;
  /** Field chain the code reads, e.g. `assets[0].purchase_cost`. */
  reads: string;
  confidence: Impact['confidence'];
  provider: string | null;
  changes: BriefChange[];
  /**
   * Type of the field in the new spec: `object` after a shape change,
   * `null` when the field is gone, `unknown` when the source is not a
   * machine readable spec.
   */
  newType: string | null;
  /** Properties of the new shape, empty for scalar changes. */
  newProperties: BriefProperty[];
}

export interface FixBrief {
  tasks: BriefTask[];
}

/**
 * Groups impacts into one task per read site and attaches the new spec
 * shape, so an agent knows not just where the code breaks but what the
 * field looks like now. Pure: the caller supplies the fetched bodies.
 */
export function buildBrief(
  impacts: readonly Impact[],
  newBodies: Readonly<Record<string, string>>,
): FixBrief {
  const tasks = new Map<string, BriefTask>();

  for (const impact of impacts) {
    const key = `${impact.contract.file}:${impact.field.line}:${impact.field.path}`;
    let task = tasks.get(key);
    if (!task) {
      task = {
        file: impact.contract.file,
        line: impact.field.line,
        reads: impact.field.path,
        confidence: impact.confidence,
        provider: impact.contract.provider,
        changes: [],
        newType: 'unknown',
        newProperties: [],
      };
      tasks.set(key, task);
    }

    const change = changeOf(impact);
    if (!task.changes.some((seen) => sameChange(seen, change))) {
      task.changes.push(change);
    }
    if (task.newType === 'unknown') {
      const shape = shapeOf(impact, newBodies);
      task.newType = shape.type;
      task.newProperties = shape.properties;
    }
  }

  return { tasks: [...tasks.values()] };
}

function changeOf(impact: Impact): BriefChange {
  const event = impact.event;
  const split = splitEndpoint(event.path);
  return {
    kind: event.kind,
    source: event.source,
    endpoint: split?.endpoint ?? null,
    eventPath: event.path,
    before: event.before,
    after: event.after,
    detail: event.detail,
  };
}

function sameChange(a: BriefChange, b: BriefChange): boolean {
  return a.eventPath === b.eventPath && a.detail === b.detail
    && a.before === b.before && a.after === b.after;
}

/**
 * Field shape in the new spec. Response schema events are resolved
 * against the fetched document; parameter and endpoint events have no
 * response shape to report, and changelog bodies are prose.
 */
function shapeOf(
  impact: Impact,
  newBodies: Readonly<Record<string, string>>,
): { type: string | null; properties: BriefProperty[] } {
  if (impact.event.category !== 'schema') {
    return { type: 'unknown', properties: [] };
  }
  const doc = parseSpec(newBodies[impact.event.source] ?? '');
  if (!doc) return { type: 'unknown', properties: [] };

  const split = splitEndpoint(impact.event.path);
  if (!split) return { type: 'unknown', properties: [] };
  const shapes = responseShapes(doc, split.endpoint);
  const exact = shapes[impact.event.path];
  if (!exact) return { type: null, properties: [] };

  const properties: BriefProperty[] = [];
  for (const [key, flat] of Object.entries(shapes)) {
    if (key === impact.event.path) continue;
    const child = childOf(key, impact.event.path);
    if (child) properties.push({ name: child, type: flat.type });
  }
  return { type: exact.type, properties };
}

/** `...purchase_cost.amount` and `...assets[].x` -> `amount`, `x`. */
function childOf(key: string, parent: string): string | null {
  let rest: string;
  if (key.startsWith(`${parent}.`)) rest = key.slice(parent.length + 1);
  else if (key.startsWith(`${parent}[]`)) rest = key.slice(parent.length + 2);
  else return null;
  const name = rest.replace(/^\./, '');
  return name || null;
}

/** `GET /pets 200[].status` splits into endpoint and remainder. */
function splitEndpoint(path: string): { endpoint: string; rest: string } | null {
  const first = path.indexOf(' ');
  const second = first < 0 ? -1 : path.indexOf(' ', first + 1);
  if (second < 0) return null;
  return { endpoint: path.slice(0, second), rest: path.slice(second + 1) };
}

/**                                                                                                                                                                        
 * New-style investigation brief for DriftLock agent context.                                                                                                             
 *                                                                                                                                                                         */
                                                                                                                                                                          
export interface InvestigationBrief {                                                                                                                                    
  schemaVersion: string;                                                                                                                                                  
  investigationId: string;                                                                                                                                               
  repository: { path: string; baseCommit: string; workingCommit: string };                                                                                                 provider: { name: string; sdk: string; sdkVersion: string | null; apiVersion: string | null; versionResolution: "pinned" | "floating" | "unknown"; };                                                                                                                                              change: { contractBefore: string; contractAfter: string; changeType: string; breaking: boolean; evidenceRefs: string[]; }; impacts: Array<{ file: string; symbol: string; lineRange?: [number, number]; evidenceRef: string; confidence: number; }>; task: { objective: string; expectedBehavior: string[]; prohibitedChanges: string[]; verificationRequirements: string[]; }; constraints: { maxAttempts: number; allowedPaths: string[]; forbiddenPaths: string[]; networkAccess: boolean; }; }                                                                                                                                                                          
export interface FixBriefOld { tasks: BriefTask[]; }                                                                                                                                                                                 
                                                                                                                                                                          
/**                                                                                                                                                                                                       
 * Validates an InvestigationBrief for required fields.                                                                                                                                                                                 */
export function validateBrief(brief: InvestigationBrief): void {                                                                                                                                                                      if (!brief.schemaVersion) throw new Error('schemaVersion required'); if (!brief.investigationId) throw new Error('investigationId required'); if (!brief.repository?.path) throw new Error('repository.path required'); if (!brief.provider?.name) throw new Error('provider.name required'); if (!brief.change?.evidenceRefs?.length) throw new Error('change.evidenceRefs required'); for (const imp of brief.impacts) { if (!imp.evidenceRef) throw new Error(`impact.evidenceRef required for ${imp.file}`); } if (!brief.task?.expectedBehavior?.length) throw new Error('task.expectedBehavior must not be empty'); if (brief.constraints?.maxAttempts < 1) throw new Error('constraints.maxAttempts must be >= 1'); }                                                                                                                                                                          
/**                                                                                                                                                                                                       
 * Builds an InvestigationBrief from DriftLock pipeline artifacts (new comprehensive signature).                                                                                                                                            */
export function buildBriefComprehensive(                                                                                                                                                                                              driftId: string, investigation: { id: string; classification: string | null; confidence: string | null; summary: string | null; impacted_files: string[]; decision: string | null; run_meta: string | null; error: string | null; started_at: string; finished_at: string | null; created_at: string; }, repo: { id: string; user_id: string; workspace: string; default_branch: string | null; agent_cmd?: string | null; agent_timeout_ms?: number | null; agent_provider?: string | null; agent_model?: string | null; monitoring: number; test_cmd?: string | null; }, changeEvent: { id: string; provider: string; sourceId: string; sourceKind: string; summary: string; severity: string; detected_at: string; payload: string; impacts: string; }, impacts: Array<{ file: string; fieldPath: string; contract: { file: string; oldValue: string; newValue: string; }; evidenceRef: string; confidence: number; }>, options?: { maxAttempts?: number; allowedPaths?: string[]; forbiddenPaths?: string[]; }): InvestigationBrief { const providerName = changeEvent.provider || 'unknown'; const sdkName = changeEvent.provider ? (changeEvent.provider === 'Stripe' ? 'stripe' : changeEvent.provider === 'GitHub' ? '@octokit/rest' : 'unknown') : 'unknown'; const sdkVersion = '^14.25.0'; const apiVersion = null; const versionResolution: 'pinned' | 'floating' | 'unknown' = apiVersion !== null ? 'pinned' : 'floating'; const evidenceRefs: string[] = []; for (const imp of impacts) { evidenceRefs.push(imp.evidenceRef); } evidenceRefs.push(`drift-${driftId}-summary`); const brief: InvestigationBrief = { schemaVersion: '1.0.0', investigationId: driftId, repository: { path: repo.workspace, baseCommit: 'unknown', workingCommit: 'unknown' }, provider: { name: providerName, sdk: sdkName, sdkVersion: sdkVersion !== null ? sdkVersion : 'unknown', apiVersion: apiVersion !== null ? apiVersion : null, versionResolution: versionResolution, }, change: { contractBefore: '', contractAfter: '', changeType: changeEvent.severity === 'breaking' ? 'breaking_change' : 'affected_field', breaking: changeEvent.severity === 'breaking', evidenceRefs: evidenceRefs, }, impacts: impacts.map((imp) => ({ file: imp.file, symbol: imp.fieldPath.split('/').pop() || 'unknown', lineRange: undefined, evidenceRef: imp.evidenceRef, confidence: imp.confidence, })), task: { objective: 'Apply the API contract change to the codebase', expectedBehavior: impacts.map((imp) => `Preserve ${imp.file} behavior consistent with evidence reference ${imp.evidenceRef}`), prohibitedChanges: ['Do not remove or weaken any test assertions', 'Do not modify files outside the impact scope', 'Do not modify the API contract'], verificationRequirements: ['Verify impacted file behavior matches the new contract', 'Preserve test integrity — no assertions may be removed or weakened'], }, constraints: { maxAttempts: options?.maxAttempts ?? 3, allowedPaths: ['src/api', 'src/components', 'src/server', 'src/api/*_test.*', 'src/components/*_test.*', 'src/server/*_test.*'], forbiddenPaths: ['.driftlock/', 'node_modules/', '__tests__/', 'src/generated/', 'package-lock.json', '.git/'], networkAccess: true, } }; if (brief.task.expectedBehavior.length === 0) { throw new Error('Brief validation failed: task.expectedBehavior must not be empty'); } if (brief.constraints.maxAttempts < 1) { throw new Error('Brief validation failed: constraints.maxAttempts must be >= 1'); } return brief; }                                                                                                                                                                          
