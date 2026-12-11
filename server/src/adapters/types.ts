import type { Mission } from '../types.js';
import type { CompiledSqlSchema } from './sqlSchemaCompactor.js';

export interface DiscoveredWorkUnit {
  unit_key: string;
  unit_type: 'slice' | 'worker' | 'commit_diff' | 'custom';
  title: string;
  content_hash: string;
  metadata_json: Record<string, unknown>;
}

export interface SyncResult {
  cursor: string;
  changed: boolean;
  commitDiffUnit?: DiscoveredWorkUnit;
}

export interface ContextPack {
  title: string;
  summary: string;
  content: string;
  staticHints: string[];
  estimatedTokens: number;
  filesIncluded: string[];
}

export interface SourceAdapter {
  readonly type: string;
  sync(mission: Mission): Promise<SyncResult>;
  discoverWorkUnits(mission: Mission): Promise<DiscoveredWorkUnit[]>;
  buildContextPack(mission: Mission, unit: DiscoveredWorkUnit): Promise<ContextPack>;
  getWorkspaceRoot(mission: Mission): string;
  getCompiledSqlSchema?(mission: Mission): Promise<CompiledSqlSchema | null>;
}
