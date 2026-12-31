import { type Rankable } from 'src/sync/choose-row';
import { parseReasons } from 'src/sync/parse-score-page';
import {
  type ScoreReason,
  type ScoreRow,
  type ScoreState,
} from 'src/sync/types';

export type StoredScoreState = 'LIVE' | 'TRIAL' | 'TOO_FEW';

export type ScoreDetails = {
  recipe: string;
  scoredAt: string;
  reasons: ScoreReason[];
};

// The app's own fields on a person, as Twenty stores them.
export type PersonScore = {
  id: string;
  dashiScore: number | null;
  dashiScoreState: StoredScoreState | null;
  dashiFirstReason: string | null;
  dashiLastSeenAt: string | null;
  dashiLink: {
    primaryLinkUrl: string | null;
    primaryLinkLabel: string | null;
    secondaryLinks?: unknown;
  } | null;
  dashiDetails: unknown;
};

export const PERSON_SCORE_SELECTION = {
  id: true,
  dashiScore: true,
  dashiScoreState: true,
  dashiFirstReason: true,
  dashiLastSeenAt: true,
  dashiLink: { primaryLinkUrl: true, primaryLinkLabel: true },
  dashiDetails: true,
} as const;

const LINK_LABEL = 'Open in hops-dashi';

const STORED_STATES: Record<ScoreState, StoredScoreState> = {
  live: 'LIVE',
  trial: 'TRIAL',
  too_few: 'TOO_FEW',
};

export const parseDetails = (value: unknown): ScoreDetails | null => {
  if (typeof value !== 'object' || value === null) {
    return null;
  }

  const { recipe, scoredAt, reasons } = value as Record<string, unknown>;

  if (
    typeof recipe !== 'string' ||
    typeof scoredAt !== 'string' ||
    Number.isNaN(Date.parse(scoredAt))
  ) {
    return null;
  }

  return { recipe, scoredAt, reasons: parseReasons(reasons) };
};

export const toPersonScore = (row: ScoreRow, address: string): PersonScore => ({
  id: row.personId,
  dashiScore: row.score,
  dashiScoreState: STORED_STATES[row.state],
  dashiFirstReason: row.reasons[0]?.text ?? '',
  dashiLastSeenAt: row.lastSeen,
  dashiLink: {
    primaryLinkUrl: `${address}${row.path}`,
    primaryLinkLabel: LINK_LABEL,
    secondaryLinks: [],
  },
  dashiDetails: {
    recipe: row.recipe,
    scoredAt: row.scoredAt,
    reasons: row.reasons,
  } satisfies ScoreDetails,
});

export const toRankable = (stored: PersonScore): Rankable | undefined => {
  const details = parseDetails(stored.dashiDetails);
  const state = (Object.keys(STORED_STATES) as ScoreState[]).find(
    (known) => STORED_STATES[known] === stored.dashiScoreState,
  );

  return details === null || state === undefined
    ? undefined
    : { recipe: details.recipe, scoredAt: details.scoredAt, state };
};

// The database gives a JSON value back with its keys in another order, so
// everything is compared by its parts. The time of scoring is left out: when
// nothing else moved, there is nothing to write.
const toComparable = (person: PersonScore): string => {
  const details = parseDetails(person.dashiDetails);

  return JSON.stringify([
    person.dashiScore === null ? null : Number(person.dashiScore).toFixed(4),
    person.dashiScoreState,
    person.dashiFirstReason ?? '',
    person.dashiLastSeenAt === null ? null : Date.parse(person.dashiLastSeenAt),
    person.dashiLink?.primaryLinkUrl ?? '',
    person.dashiLink?.primaryLinkLabel ?? '',
    details?.recipe ?? null,
    (details?.reasons ?? []).map(({ text, effect }) => [text, effect]),
  ]);
};

export const isSameScore = (
  stored: PersonScore,
  wanted: PersonScore,
): boolean => toComparable(stored) === toComparable(wanted);
