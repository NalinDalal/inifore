import type { Finding, SourceFile } from '../types.ts';
import { makeFinding } from './shared.ts';

const PROTO_LIB = /\b(@grpc\/grpc-js|@grpc\/proto-loader|protobufjs|@connectrpc\/connect|connectrpc|grpc-web|twirp)\b/;

/** RPC consumption: protobuf definitions, generated stubs, gRPC clients. */
export function detectRpc(files: readonly SourceFile[]): Finding[] {
  const out: Finding[] = [];

  for (const file of files) {
    const isProto = file.path.endsWith('.proto');
    file.lines.forEach((line, i) => {
      const number = i + 1;

      if (isProto) {
        if (/\b(service|rpc|message)\s+\w+/.test(line)) {
          out.push(makeFinding('rpc', file, number, line, {
            target: file.path,
            detail: 'protobuf service or message definition',
          }));
        }
        return;
      }

      const lib = line.match(PROTO_LIB)?.[0];
      if (lib) {
        out.push(makeFinding('rpc', file, number, line, {
          target: lib,
          detail: 'RPC client library',
        }));
      }
    });
  }

  return out;
}
