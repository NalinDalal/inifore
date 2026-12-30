import type { Finding, SourceFile } from '../types.ts';
import { matchText } from '../providers.ts';
import { isCode, makeFinding } from './shared.ts';

const ROUTE = /\b(app|router|server|fastify|routes|framework)\s*\.\s*(post|put|all|use)\s*\(\s*(['"`])([^'"`]+)\3/;
const ROUTE_HINT = /hook|callback|event|notify|receive|consumer|listener/i;
const SIGNATURE = /\b(constructEvent(Async)?|verifyWebhookSignature|verifySignature|verifyWebhook|checkSignature|svix|verifyPayload)\b/;
const SIGNATURE_HEADER = /x-(stripe|shopify|github|slack|twilio|webhook)-signature|stripe-signature|x-hub-signature/i;

/**
 * Webhook consumption: routes the provider posts to, plus signature
 * verification and the headers that name the provider.
 */
export function detectWebhook(files: readonly SourceFile[]): Finding[] {
  const out: Finding[] = [];

  for (const file of files) {
    if (!isCode(file)) continue;
    file.lines.forEach((line, i) => {
      const number = i + 1;

      const route = line.match(ROUTE);
      if (route && ROUTE_HINT.test(route[4])) {
        out.push(makeFinding('webhook', file, number, line, {
          target: route[4],
          detail: `${route[2]} route receiving provider events`,
          provider: matchText(route[4]),
        }));
        return;
      }

      const check = line.match(SIGNATURE)?.[0];
      if (check) {
        out.push(makeFinding('webhook', file, number, line, {
          target: check,
          detail: 'signature verification',
          provider: matchText(line),
        }));
        return;
      }

      const header = line.match(SIGNATURE_HEADER)?.[0];
      if (header) {
        out.push(makeFinding('webhook', file, number, line, {
          target: header,
          detail: 'provider signature header',
          provider: matchText(header),
        }));
      }
    });
  }

  return out;
}
