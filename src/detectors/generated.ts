import type { Finding, SourceFile } from '../types.ts';
import { matchText } from '../providers.ts';
import { makeFinding } from './shared.ts';

const GENERATED_PATH = /(^|\/)(__generated__|generated|gen|codegen|openapi|swagger)(\/|\.)|\.generated\./;
const SPEC_FILE = /^(openapi|swagger)[-.]?\w*\.(json|ya?ml)$/i;
const SPEC_TOOL = /\b(openapi-generator|swagger-codegen|orval|nswag|graphql-codegen|quicktype)\b/;

/**
 * Generated clients and spec files: code produced from a spec, and the
 * spec files themselves, which are the cheapest drift signal to diff.
 */
export function detectGenerated(files: readonly SourceFile[]): Finding[] {
  const out: Finding[] = [];

  for (const file of files) {
    const name = file.path.split('/').pop() ?? file.path;

    if (SPEC_FILE.test(name)) {
      out.push(makeFinding('spec-file', file, 1, name, {
        target: file.path,
        detail: 'API spec file, diffable baseline',
        provider: matchText(name) ?? matchText(file.path),
      }));
    }

    if (GENERATED_PATH.test(file.path)) {
      out.push(makeFinding('generated-client', file, 1, file.path, {
        target: file.path,
        detail: 'path looks machine generated',
        provider: matchText(file.path),
      }));
      continue;
    }

    file.lines.forEach((line, i) => {
      const tool = line.match(SPEC_TOOL)?.[0];
      if (!tool) return;
      out.push(makeFinding('generated-client', file, i + 1, line, {
        target: tool,
        detail: 'client generation tool',
        provider: matchText(line),
      }));
    });
  }

  return out;
}
