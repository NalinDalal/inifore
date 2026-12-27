import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { scan } from '../src/scan.ts';

interface Expected {
  provider: string;
  type: string;
  targetIncludes: string;
  confidence?: 'definite' | 'probable' | 'unresolved';
}

interface GroundTruth {
  name: string;
  expected: Expected[];
  forbidden: Array<{ provider?: string; targetIncludes?: string }>;
}

interface MatchResult {
  expected: Expected;
  found: boolean;
  confidenceMatch: boolean;
  matchedBy?: string;
}

function haystackOfIntegration(i: any): string {
  return [i.provider, i.target, i.packageName, i.host, ...(i.evidence ?? []).map((e: any) => `${e.file} ${e.detail} ${e.snippet}`)].filter(Boolean).join(' ').toLowerCase();
}

function matchesExpected(i: any, e: Expected): boolean {
  const hay = haystackOfIntegration(i);
  const providerOk = i.provider?.toLowerCase().includes(e.provider.toLowerCase()) || hay.includes(e.provider.toLowerCase());
  const typeOk = i.type === e.type;
  const targetOk = hay.includes(e.targetIncludes.toLowerCase());
  return providerOk && typeOk && targetOk;
}

test('discovery fixtures: precision/recall report (node/ts, python, go)', async () => {
  const root = join(import.meta.dirname, 'fixtures', 'discovery');
  const dirs = (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const reports: string[] = [];
  let totalExpected = 0;
  let totalFound = 0;
  let totalForbidden = 0;
  let totalConfidence = 0;
  let totalConfidenceMatches = 0;
  let totalIntegrations = 0;
  let totalDuplicateKeys = 0;

  for (const dir of dirs) {
    const base = join(root, dir);
    const truth = JSON.parse(await readFile(join(base, 'ground-truth.json'), 'utf8')) as GroundTruth;
    const inventory = await scan(join(base, 'repo'));
    const integrations = inventory.integrations ?? [];
    totalIntegrations += integrations.length;

    const keys = integrations.map((i) => `${i.provider}|${i.type}|${i.direction}|${i.target ?? ''}`);
    const dupes = keys.length - new Set(keys).size;
    totalDuplicateKeys += dupes;

    const results: MatchResult[] = truth.expected.map((e) => {
      const match = integrations.find((i) => matchesExpected(i, e));
      const confidenceMatch = match && e.confidence ? match.confidence === e.confidence : true;
      if (e.confidence) {
        totalConfidence += 1;
        if (confidenceMatch) totalConfidenceMatches += 1;
      }
      return { expected: e, found: Boolean(match), confidenceMatch, matchedBy: match ? `${match.provider} ${match.target ?? match.packageName ?? ''} (${match.confidence})` : undefined };
    });

    const forbiddenHits = truth.forbidden.filter((f) => integrations.some((i) => {
      const hay = haystackOfIntegration(i);
      const providerBad = f.provider ? i.provider.toLowerCase().includes(f.provider.toLowerCase()) : false;
      const targetBad = f.targetIncludes ? hay.includes(f.targetIncludes.toLowerCase()) : false;
      return providerBad || targetBad;
    }));

    const found = results.filter((r) => r.found).length;
    totalExpected += truth.expected.length;
    totalFound += found;
    totalForbidden += forbiddenHits.length;

    reports.push(`\n[${truth.name}]`);
    reports.push(`  integrations: ${integrations.length}, duplicates: ${dupes}`);
    reports.push(`  recall: ${found}/${truth.expected.length}`);
    for (const r of results) {
      reports.push(`  ${r.found ? 'PASS' : 'MISS'} ${r.expected.provider} ${r.expected.type} ${r.expected.targetIncludes} ${r.expected.confidence ?? ''}${r.matchedBy ? ` -> ${r.matchedBy}` : ''}`);
    }
    reports.push(`  forbidden hits: ${forbiddenHits.length}${forbiddenHits.length ? ` (${forbiddenHits.map((f) => f.provider ?? f.targetIncludes).join(', ')})` : ''}`);

    // Fixture-level assertions (minimum bar for MVP)
    assert.equal(forbiddenHits.length, 0, `${truth.name}: forbidden findings present`);
    assert.ok(found >= Math.ceil(truth.expected.length * 0.75), `${truth.name}: recall too low (${found}/${truth.expected.length})`);
  }

  const precisionProxy = (totalFound) / Math.max(1, (totalFound + totalForbidden));
  const recall = totalFound / Math.max(1, totalExpected);
  const confidenceAccuracy = totalConfidenceMatches / Math.max(1, totalConfidence);
  const duplicateRate = totalDuplicateKeys / Math.max(1, totalIntegrations);

  reports.push('\n[summary]');
  reports.push(`  expected: ${totalExpected}`);
  reports.push(`  found: ${totalFound}`);
  reports.push(`  recall: ${(recall * 100).toFixed(1)}%`);
  reports.push(`  precision_proxy: ${(precisionProxy * 100).toFixed(1)}% (found / (found + forbidden_hits))`);
  reports.push(`  forbidden_hits: ${totalForbidden}`);
  reports.push(`  confidence_accuracy: ${(confidenceAccuracy * 100).toFixed(1)}% (${totalConfidenceMatches}/${totalConfidence})`);
  reports.push(`  duplicate_integration_rate: ${(duplicateRate * 100).toFixed(1)}% (${totalDuplicateKeys}/${totalIntegrations})`);

  console.log(reports.join('\n'));

  assert.ok(recall >= 0.75, `overall recall too low: ${(recall * 100).toFixed(1)}%`);
  assert.equal(totalForbidden, 0, 'forbidden findings detected');
});
