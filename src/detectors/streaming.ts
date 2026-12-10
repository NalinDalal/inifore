import type { Finding, SourceFile } from '../types.ts';
import { matchUrl } from '../providers.ts';
import { isCode, makeFinding } from './shared.ts';

const WS_URL = /wss?:\/\/[^\s'"`<>)\]}]+/;
const WS_CLIENT = /\b(new WebSocket|WebSocket\(|EventSource\(|socket\.on\s*\(\s*['"]message|\.onmessage\s*=|addEventListener\s*\(\s*['"]message)/;

/** Streaming consumption: WebSockets, SSE, and persistent connections. */
export function detectStreaming(files: readonly SourceFile[]): Finding[] {
  const out: Finding[] = [];

  for (const file of files) {
    if (!isCode(file)) continue;
    file.lines.forEach((line, i) => {
      const number = i + 1;
      const url = line.match(WS_URL)?.[0] ?? null;

      if (url) {
        out.push(makeFinding('streaming', file, number, line, {
          target: url.replace(/[.,;:]+$/, ''),
          detail: 'stream endpoint URL',
          provider: matchUrl(url)?.name ?? null,
        }));
        return;
      }

      if (WS_CLIENT.test(line)) {
        out.push(makeFinding('streaming', file, number, line, {
          target: null,
          detail: 'stream client or message handler',
          provider: null,
        }));
      }
    });
  }

  return out;
}
