import { Injectable, Logger } from '@nestjs/common';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

export type AiWorkKey =
  | 'match_scorer'
  | 'application_writer'
  | 'agent_runtime'
  | 'generic';

export type DiscoveryAiPulse = {
  active: boolean;
  workKey: AiWorkKey | null;
  /** Temporary display name by work — rename later in FE if desired. */
  workLabel: string | null;
  provider: string | null;
  model: string | null;
  startedAt: string | null;
  lastCompletedAt: string | null;
  lastWorkLabel: string | null;
  lastProvider: string | null;
  lastModel: string | null;
};

export type DiscoveryValidationPulse = {
  at: string;
  sourceKey: string | null;
  fetched: number;
  accepted: number;
  rejected: number;
  reasons: Record<string, number>;
} | null;

export type DiscoveryPulse = {
  ai: DiscoveryAiPulse;
  validation: DiscoveryValidationPulse;
};

const WORK_LABELS: Record<AiWorkKey, string> = {
  match_scorer: 'Match Scorer',
  application_writer: 'Application Writer',
  agent_runtime: 'Agent Runtime',
  generic: 'AI Worker',
};

const EMPTY_AI: DiscoveryAiPulse = {
  active: false,
  workKey: null,
  workLabel: null,
  provider: null,
  model: null,
  startedAt: null,
  lastCompletedAt: null,
  lastWorkLabel: null,
  lastProvider: null,
  lastModel: null,
};

/** Shared file so API HTTP process and worker process see the same pulse. */
function pulseFilePath() {
  return join(process.cwd(), '.data', 'job-agent-discovery-pulse.json');
}

@Injectable()
export class DiscoveryPulseService {
  private readonly logger = new Logger(DiscoveryPulseService.name);

  private ai: DiscoveryAiPulse = { ...EMPTY_AI };
  private validation: DiscoveryValidationPulse = null;

  constructor() {
    this.hydrateFromDisk();
  }

  beginAiWork(workKey: AiWorkKey = 'generic') {
    this.hydrateFromDisk();
    this.ai = {
      ...this.ai,
      active: true,
      workKey,
      workLabel: WORK_LABELS[workKey],
      provider: null,
      model: null,
      startedAt: new Date().toISOString(),
    };
    this.persist();
  }

  endAiWork(input?: { provider?: string | null; model?: string | null }) {
    this.hydrateFromDisk();
    const provider = input?.provider ?? this.ai.provider;
    const model = input?.model ?? this.ai.model;
    this.ai = {
      active: false,
      workKey: null,
      workLabel: null,
      provider: null,
      model: null,
      startedAt: null,
      lastCompletedAt: new Date().toISOString(),
      lastWorkLabel: this.ai.workLabel,
      lastProvider: provider ?? null,
      lastModel: model ?? null,
    };
    this.persist();
  }

  setAiProviderModel(provider: string | null, model: string | null) {
    this.hydrateFromDisk();
    if (!this.ai.active) return;
    this.ai = {
      ...this.ai,
      provider,
      model,
    };
    this.persist();
  }

  recordValidation(input: {
    sourceKey?: string | null;
    fetched: number;
    accepted: number;
    rejected: number;
    reasons: Record<string, number>;
  }) {
    this.hydrateFromDisk();
    this.validation = {
      at: new Date().toISOString(),
      sourceKey: input.sourceKey ?? null,
      fetched: input.fetched,
      accepted: input.accepted,
      rejected: input.rejected,
      reasons: input.reasons,
    };
    this.persist();
  }

  getPulse(): DiscoveryPulse {
    this.hydrateFromDisk();
    return {
      ai: { ...this.ai },
      validation: this.validation ? { ...this.validation } : null,
    };
  }

  private hydrateFromDisk() {
    try {
      const path = pulseFilePath();
      if (!existsSync(path)) return;
      const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<DiscoveryPulse>;
      if (raw.ai && typeof raw.ai === 'object') {
        this.ai = { ...EMPTY_AI, ...raw.ai };
      }
      if (raw.validation === null) {
        this.validation = null;
      } else if (raw.validation && typeof raw.validation === 'object') {
        this.validation = raw.validation;
      }
    } catch (error) {
      this.logger.warn(
        `Could not read discovery pulse file: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private persist() {
    try {
      const path = pulseFilePath();
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(
        path,
        JSON.stringify(
          {
            ai: this.ai,
            validation: this.validation,
          },
          null,
          2,
        ),
        'utf8',
      );
    } catch (error) {
      this.logger.warn(
        `Could not write discovery pulse file: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
