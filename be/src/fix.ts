#!/usr/bin/env node
import { parseObserveArgs } from './observer/args.ts';
import { runFix } from './agent/fixRun.ts';
import type { FixArgs } from './agent/fixRun.ts';

function takeFlag(argv: readonly string[], name: string): { value: string | null; rest: string[] } {
  const rest: string[] = [];
  let value: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === `--${name}`) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        value = next;
        i += 1;
      }
      continue;
    }
    if (arg.startsWith(`--${name}=`)) {
      value = arg.slice(name.length + 3);
      continue;
    }
    rest.push(arg);
  }
  return { value, rest };
}

function parseFixArgs(argv: readonly string[]): FixArgs {
  const agent = takeFlag(argv, 'agent');
  const base = takeFlag(agent.rest, 'base');
  const test = takeFlag(base.rest, 'test');
  const rounds = takeFlag(test.rest, 'max-rounds');
  const proofMode = takeFlag(rounds.rest, 'proof-mode');
  const common = parseObserveArgs(proofMode.rest);
  const maxRounds = rounds.value ? Number.parseInt(rounds.value, 10) : 3;
  const trustAgentProof = argv.includes('--trust-agent-proof') || proofMode.value === 'agent_attested_unsafe';
  return {
    ...common,
    agent: agent.value,
    base: base.value,
    test: test.value ?? 'npm test',
    maxRounds: Number.isFinite(maxRounds) && maxRounds > 0 ? maxRounds : 3,
    allowDirty: argv.includes('--allow-dirty'),
    prepareOnly: argv.includes('--prepare'),
    trustAgentProof,
    proofMode: (proofMode.value === 'agent_driven' || proofMode.value === 'agent_attested_unsafe') ? proofMode.value : (trustAgentProof ? 'agent_attested_unsafe' : 'deterministic'),
  };
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseFixArgs(argv);
  const result = await runFix(args);
  return result.code;
}

process.exitCode = await main(process.argv.slice(2));
