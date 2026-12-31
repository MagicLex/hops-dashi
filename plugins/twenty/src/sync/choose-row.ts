import { type ScoreState } from 'src/sync/types';

export type Rankable = {
  recipe: string;
  state: ScoreState;
  scoredAt: string;
};

const STATE_RANK: Record<ScoreState, number> = { live: 2, trial: 1, too_few: 0 };

// After this time a result of another recipe no longer holds its place.
const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1_000;

// A person can have one row per recipe, and Twenty has room for one. A score
// that has proved itself comes before a trial, and a trial before none at all.
// The newest comes first within a state. The recipe's name settles the rest,
// so that two runs over the same rows never disagree.
export const shouldReplace = (
  current: Rankable | undefined,
  candidate: Rankable,
): boolean => {
  if (current === undefined) {
    return true;
  }

  const ageDifferenceMs =
    Date.parse(candidate.scoredAt) - Date.parse(current.scoredAt);

  if (current.recipe === candidate.recipe) {
    return ageDifferenceMs >= 0;
  }

  if (ageDifferenceMs > STALE_AFTER_MS) {
    return true;
  }

  if (ageDifferenceMs < -STALE_AFTER_MS) {
    return false;
  }

  const rankDifference = STATE_RANK[candidate.state] - STATE_RANK[current.state];

  if (rankDifference !== 0) {
    return rankDifference > 0;
  }

  if (ageDifferenceMs !== 0) {
    return ageDifferenceMs > 0;
  }

  return candidate.recipe < current.recipe;
};
