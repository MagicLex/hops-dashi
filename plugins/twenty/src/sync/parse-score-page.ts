import {
  type ScorePage,
  type ScoreReason,
  type ScoreRow,
  type ScoreState,
} from 'src/sync/types';

const MAX_REASONS = 3;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATES: readonly ScoreState[] = ['live', 'trial', 'too_few'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseTime = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }

  const time = Date.parse(value);

  return Number.isNaN(time) ? null : new Date(time).toISOString();
};

export const parseReasons = (value: unknown): ScoreReason[] =>
  (Array.isArray(value) ? value : [])
    .filter(isRecord)
    .filter(
      (reason) =>
        typeof reason.text === 'string' &&
        reason.text.trim() !== '' &&
        typeof reason.effect === 'number' &&
        Number.isFinite(reason.effect),
    )
    .slice(0, MAX_REASONS)
    .map((reason) => ({
      text: (reason.text as string).trim(),
      effect: reason.effect as number,
    }));

const parseRow = (value: unknown): ScoreRow | null => {
  if (!isRecord(value)) {
    return null;
  }

  const state = STATES.find((known) => known === value.state);
  const scoredAt = parseTime(value.scored_at);

  // One ID that is no UUID would make Twenty refuse the whole batch.
  if (
    typeof value.person_id !== 'string' ||
    !UUID_PATTERN.test(value.person_id) ||
    typeof value.recipe !== 'string' ||
    state === undefined ||
    scoredAt === null
  ) {
    return null;
  }

  const hasScore =
    typeof value.score === 'number' && value.score >= 0 && value.score <= 1;

  if (state !== 'too_few' && !hasScore) {
    return null;
  }

  const personId = value.person_id.toLowerCase();
  const hasPath =
    typeof value.path === 'string' && /^\/(?![/\\])/.test(value.path);

  return {
    personId,
    recipe: value.recipe,
    state,
    score:
      state === 'too_few'
        ? null
        : Math.round((value.score as number) * 10_000) / 10_000,
    reasons: parseReasons(value.reasons),
    lastSeen: parseTime(value.last_seen),
    scoredAt,
    path: hasPath
      ? (value.path as string)
      : `/?person=${encodeURIComponent(personId)}`,
  };
};

// Returns null when the answer is no page of scores at all.
export const parseScorePage = (body: unknown): ScorePage | null => {
  if (!isRecord(body) || !Array.isArray(body.rows)) {
    return null;
  }

  const { next } = body;

  if (
    next !== null &&
    next !== undefined &&
    typeof next !== 'string' &&
    typeof next !== 'number'
  ) {
    return null;
  }

  const rows = body.rows
    .map(parseRow)
    .filter((row): row is ScoreRow => row !== null);

  return {
    rows,
    skippedRows: body.rows.length - rows.length,
    next:
      next === null || next === undefined || next === '' ? null : String(next),
  };
};
