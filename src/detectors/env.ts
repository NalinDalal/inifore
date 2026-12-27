import type { Finding, SourceFile } from '../types.ts';
import { matchText } from '../providers.ts';
import { makeFinding } from './shared.ts';

const READS: { re: RegExp; label: string }[] = [
  { re: /\bprocess\.env\.([A-Za-z0-9_]+)/g, label: 'process.env' },
  { re: /\bprocess\.env\[\s*['"]([^'"]+)['"]\s*\]/g, label: 'process.env' },
  { re: /\bimport\.meta\.env\.([A-Za-z0-9_]+)/g, label: 'import.meta.env' },
  { re: /\bDeno\.env\.get\(\s*['"]([^'"]+)['"]\s*\)/g, label: 'Deno.env' },
  { re: /\bos\.environ(?:\.get)?\(\s*['"]([A-Za-z0-9_]+)['"]\s*\)/g, label: 'os.environ' },
  { re: /\bos\.environ\[\s*['"]([A-Za-z0-9_]+)['"]\s*\]/g, label: 'os.environ' },
  { re: /\b(?:os\.)?getenv\(\s*['"]([A-Za-z0-9_]+)['"]\s*\)/gi, label: 'getenv' },
  { re: /\bos\.Getenv\(\s*['"]([A-Za-z0-9_]+)['"]\s*\)/g, label: 'os.Getenv' },
];

const CREDENTIAL = /KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|AUTH/i;
const ENDPOINT = /URL|URI|HOST|ENDPOINT|BASE/i;

/**
 * Environment variable consumption: every read of a config or credential
 * variable, attributed to a provider when the name says which one.
 */
export function detectEnv(files: readonly SourceFile[]): Finding[] {
  const out: Finding[] = [];

  for (const file of files) {
    file.lines.forEach((line, i) => {
      for (const { re, label } of READS) {
        re.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = re.exec(line)) !== null) {
          const name = match[1];
          out.push(makeFinding('env-var', file, i + 1, line, {
            target: name,
            detail: classify(name, label),
            provider: matchText(name),
            confidence: 'probable',
          }));
        }
      }
    });
  }

  return out;
}

function classify(name: string, label: string): string {
  if (CREDENTIAL.test(name)) return `credential read via ${label}`;
  if (ENDPOINT.test(name)) return `endpoint config read via ${label}`;
  return `config read via ${label}`;
}
