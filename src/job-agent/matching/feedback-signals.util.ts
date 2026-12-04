export type ExploreFeedbackReason = 'location' | 'low_pay' | 'custom';

export type FeedbackSignalEntry = {
  kind: ExploreFeedbackReason;
  jobPostingId: string;
  companyName?: string;
  locationText?: string | null;
  message?: string;
  at: string;
};

export type FeedbackSignals = {
  avoidLocations: string[];
  avoidNotes: string[];
  minSalaryFloor?: number;
  recent: FeedbackSignalEntry[];
};

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
}

function uniqPush(list: string[], value: string, max = 40) {
  const normalized = value.trim();
  if (!normalized) return list;
  const lower = normalized.toLowerCase();
  if (list.some((item) => item.toLowerCase() === lower)) return list;
  return [...list, normalized].slice(-max);
}

export function parseFeedbackSignals(raw: unknown): FeedbackSignals {
  if (!raw || typeof raw !== 'object') {
    return { avoidLocations: [], avoidNotes: [], recent: [] };
  }
  const value = raw as Record<string, unknown>;
  const recentRaw = Array.isArray(value.recent) ? value.recent : [];
  const recent: FeedbackSignalEntry[] = recentRaw
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .map((item): FeedbackSignalEntry => {
      const kind: ExploreFeedbackReason =
        item.kind === 'location' ||
        item.kind === 'low_pay' ||
        item.kind === 'custom'
          ? item.kind
          : 'custom';
      return {
        kind,
        jobPostingId:
          typeof item.jobPostingId === 'string' ? item.jobPostingId : '',
        companyName:
          typeof item.companyName === 'string' ? item.companyName : undefined,
        locationText:
          typeof item.locationText === 'string' ? item.locationText : null,
        message: typeof item.message === 'string' ? item.message : undefined,
        at: typeof item.at === 'string' ? item.at : new Date().toISOString(),
      };
    })
    .filter((item) => item.jobPostingId)
    .slice(-30);

  return {
    avoidLocations: asStringArray(value.avoidLocations).slice(-40),
    avoidNotes: asStringArray(value.avoidNotes).slice(-40),
    minSalaryFloor:
      typeof value.minSalaryFloor === 'number' && Number.isFinite(value.minSalaryFloor)
        ? value.minSalaryFloor
        : undefined,
    recent,
  };
}

export function locationTokensFromText(locationText?: string | null): string[] {
  if (!locationText) return [];
  return locationText
    .split(/[,|/·•\-–—]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 3)
    .slice(0, 6);
}

export function applySkipFeedback(input: {
  existing: unknown;
  reason: ExploreFeedbackReason;
  message?: string;
  jobPostingId: string;
  companyName?: string;
  locationText?: string | null;
  salaryMax?: number | null;
  salaryMin?: number | null;
}): FeedbackSignals {
  const next = parseFeedbackSignals(input.existing);
  const entry: FeedbackSignalEntry = {
    kind: input.reason,
    jobPostingId: input.jobPostingId,
    companyName: input.companyName,
    locationText: input.locationText,
    message: input.message?.trim() || undefined,
    at: new Date().toISOString(),
  };
  next.recent = [...next.recent, entry].slice(-30);

  if (input.reason === 'location') {
    for (const token of locationTokensFromText(input.locationText)) {
      next.avoidLocations = uniqPush(next.avoidLocations, token);
    }
    if (input.message?.trim()) {
      next.avoidNotes = uniqPush(next.avoidNotes, input.message.trim());
    }
  }

  if (input.reason === 'low_pay') {
    const floorCandidates = [input.salaryMax, input.salaryMin].filter(
      (value): value is number => typeof value === 'number' && Number.isFinite(value),
    );
    if (floorCandidates.length) {
      const bump = Math.max(...floorCandidates);
      next.minSalaryFloor = Math.max(next.minSalaryFloor ?? 0, bump);
    }
    if (input.message?.trim()) {
      next.avoidNotes = uniqPush(next.avoidNotes, input.message.trim());
    }
  }

  if (input.reason === 'custom' && input.message?.trim()) {
    next.avoidNotes = uniqPush(next.avoidNotes, input.message.trim());
  }

  return next;
}

export function feedbackHardRejectReasons(input: {
  signals: FeedbackSignals;
  locationHaystack: string;
  descriptionHaystack: string;
  salaryMax?: number | null;
}): string[] {
  const reasons: string[] = [];
  const location = input.locationHaystack.toLowerCase();
  const description = input.descriptionHaystack.toLowerCase();

  for (const avoid of input.signals.avoidLocations) {
    const needle = avoid.toLowerCase();
    if (needle.length >= 3 && location.includes(needle)) {
      reasons.push(`feedback_avoid_location:${avoid}`);
      break;
    }
  }

  const salaryFloor = input.signals.minSalaryFloor;
  if (
    salaryFloor != null &&
    input.salaryMax != null &&
    input.salaryMax < salaryFloor
  ) {
    reasons.push('feedback_salary_below_learned_floor');
  }

  for (const note of input.signals.avoidNotes) {
    const needle = note.toLowerCase().trim();
    if (needle.length < 4) continue;
    // Only hard-reject on short concrete phrases that clearly appear.
    if (needle.length <= 48 && description.includes(needle)) {
      reasons.push('feedback_avoid_note');
      break;
    }
  }

  return reasons;
}
