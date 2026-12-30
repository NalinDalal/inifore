import type { DriftEvent } from '../observer/types.ts';

/** Where a field expectation came from in the source. */
export type ContractSource = 'destructure' | 'property-access' | 'zod';

export interface FieldExpectation {
  /** `email`, `user.email`, `items[].id`. */
  path: string;
  type: string;
  line: number;
  /** Source line at capture time so later edits cannot change the evidence. */
  snippet?: string;
}

export interface Contract {
  file: string;
  /** Line of the call site or schema definition. */
  line: number;
  source: ContractSource;
  provider: string | null;
  target: string | null;
  snippet: string;
  fields: FieldExpectation[];
}

export interface Impact {
  event: DriftEvent;
  contract: Contract;
  field: FieldExpectation;
  /** `exact` when the paths match outright, `field` on a suffix match. */
  confidence: 'exact' | 'field';
}

export interface ContractInventory {
  repo: string;
  capturedAt: string;
  filesScanned: number;
  contracts: Contract[];
  counts: Record<string, number>;
}
