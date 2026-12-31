import { describe, expect, it } from 'vitest';

import { type Rankable, shouldReplace } from 'src/sync/choose-row';

const result = (
  recipe: string,
  state: Rankable['state'],
  day: number,
): Rankable => ({
  recipe,
  state,
  scoredAt: `2026-01-${String(day).padStart(2, '0')}T00:00:00.000Z`,
});

describe('shouldReplace', () => {
  it('should follow a recipe from live back to trial', () => {
    expect(shouldReplace(result('a', 'live', 1), result('a', 'trial', 2))).toBe(true);
  });

  it('should not go back to an older result of the same recipe', () => {
    expect(shouldReplace(result('a', 'trial', 2), result('a', 'trial', 1))).toBe(false);
  });

  it('should keep a live score before a newer trial of another recipe', () => {
    expect(shouldReplace(result('a', 'live', 1), result('b', 'trial', 2))).toBe(false);
  });

  it('should let go of a live score that is no longer renewed', () => {
    expect(shouldReplace(result('a', 'live', 1), result('b', 'trial', 9))).toBe(true);
  });

  it('should settle a tie the same way in both orders', () => {
    const first = result('a', 'live', 1);
    const second = result('b', 'live', 1);

    expect(shouldReplace(first, second)).toBe(false);
    expect(shouldReplace(second, first)).toBe(true);
  });
});
