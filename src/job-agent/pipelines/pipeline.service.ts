import { Injectable } from '@nestjs/common';
import { BACKGROUND_TASK_TYPES } from '../job-agent.constants';
import { MatchingService } from '../matching/matching.service';
import { BackgroundTasksService } from '../tasks/tasks.service';
import { NormalizeService } from './normalize.service';

export type PipelineStage = 'normalize' | 'validate' | 'match' | 'full';

@Injectable()
export class PipelineService {
  constructor(
    private readonly normalizeService: NormalizeService,
    private readonly matchingService: MatchingService,
    private readonly backgroundTasks: BackgroundTasksService,
  ) {}

  async enqueue(
    userId: string,
    jobPostingId: string,
    stage: PipelineStage = 'full',
  ) {
    return this.backgroundTasks.enqueueTask({
      userId,
      type: BACKGROUND_TASK_TYPES.pipeline,
      payload: {
        stage,
        jobPostingId,
      },
    });
  }

  /** Used by discover/import to chain work without waiting on HTTP. */
  async enqueueAfterDiscover(input: {
    userId: string;
    jobPostingId: string;
  }) {
    return this.backgroundTasks.enqueueTask({
      userId: input.userId,
      type: BACKGROUND_TASK_TYPES.pipeline,
      payload: {
        stage: 'full',
        jobPostingId: input.jobPostingId,
      },
    });
  }

  async runStage(input: {
    userId?: string | null;
    jobPostingId: string;
    stage: PipelineStage;
  }) {
    const stage = input.stage || 'full';

    if (stage === 'normalize') {
      return {
        stage,
        normalize: await this.normalizeService.normalizeJobPosting(
          input.jobPostingId,
          input.userId,
        ),
      };
    }

    if (stage === 'validate') {
      return {
        stage,
        validate: await this.normalizeService.validateJobPosting(
          input.jobPostingId,
          input.userId,
        ),
      };
    }

    if (stage === 'match') {
      if (!input.userId) {
        throw new Error('userId required for match stage');
      }
      return {
        stage,
        match: await this.matchingService.matchForUser(
          input.userId,
          input.jobPostingId,
        ),
      };
    }

    // full: normalize/validate then match when user present
    const validate = await this.normalizeService.validateJobPosting(
      input.jobPostingId,
      input.userId,
    );

    let match = null;
    if (input.userId && validate.valid) {
      match = await this.matchingService.matchForUser(
        input.userId,
        validate.jobPostingId,
      );
    } else if (input.userId && !validate.valid) {
      match = await this.matchingService.matchForUser(
        input.userId,
        validate.jobPostingId,
      );
    }

    return {
      stage: 'full',
      validate,
      match,
    };
  }
}
