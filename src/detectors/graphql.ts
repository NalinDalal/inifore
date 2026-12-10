import type { Finding, SourceFile } from '../types.ts';
import { makeFinding } from './shared.ts';

const CLIENT_LIB = /\b(apollo-client|@apollo\/client|graphql-request|urql|relay-runtime|relay|@urql\/core|gql_tada)\b/;
const CLIENT_CALL = /\b(useQuery|useMutation|useSubscription|useLazyQuery|client\.request|graphqlClient|gql`)/;
const OPERATION = /\b(query|mutation|subscription)\s+[A-Za-z_]/;

/** GraphQL consumption: client libraries, operation definitions, schema files. */
export function detectGraphql(files: readonly SourceFile[]): Finding[] {
  const out: Finding[] = [];

  for (const file of files) {
    const isSchema = /\.(graphql|gql)$/.test(file.path);
    file.lines.forEach((line, i) => {
      const number = i + 1;

      if (isSchema && OPERATION.test(line)) {
        out.push(makeFinding('graphql', file, number, line, {
          target: file.path,
          detail: 'schema or operation definition',
        }));
        return;
      }
      if (isSchema) return;

      const lib = line.match(CLIENT_LIB)?.[0];
      if (lib) {
        out.push(makeFinding('graphql', file, number, line, {
          target: lib,
          detail: 'GraphQL client library',
        }));
        return;
      }

      if (CLIENT_CALL.test(line)) {
        out.push(makeFinding('graphql', file, number, line, {
          target: null,
          detail: 'GraphQL operation call',
        }));
      }
    });
  }

  return out;
}
