import { type CoreApiClient } from 'twenty-client-sdk/core';

import { PERSON_SCORE_SELECTION, type PersonScore } from 'src/sync/person-score';
import { withRetry } from 'src/sync/with-retry';

// The most records that Twenty reads or writes in one call.
export const PEOPLE_BATCH_SIZE = 200;

export type PeopleClient = Pick<CoreApiClient, 'query' | 'mutation'>;

const isTemporary = (error: unknown): boolean => {
  const errors = (error as { errors?: unknown } | null)?.errors;
  const isRateLimited =
    Array.isArray(errors) &&
    errors.some(
      (entry) =>
        (entry as { extensions?: { code?: string } } | null)?.extensions
          ?.code === 'RATE_LIMITED',
    );

  return (
    isRateLimited ||
    /\b(429|502|503|504|too many requests|rate limit\w*|bad gateway|service unavailable|gateway time-?out|timed out|fetch failed|econnreset|econnrefused)\b/i.test(
      error instanceof Error ? error.message : String(error),
    )
  );
};

export const readPeople = async (
  client: PeopleClient,
  ids: string[],
  retryDelaysMs: readonly number[],
): Promise<Map<string, PersonScore>> => {
  const result = await withRetry(
    async () =>
      client.query({
        people: {
          __args: { filter: { id: { in: ids } }, first: ids.length },
          edges: { node: PERSON_SCORE_SELECTION },
        },
      }),
    { delaysMs: retryDelaysMs, isRetryable: isTemporary },
  );
  const edges = (result?.people?.edges ?? []) as { node: PersonScore }[];

  return new Map(edges.map(({ node }) => [node.id, node]));
};

// Twenty has no call that updates many people with a value each, other than
// this one: with `upsert` an ID that exists is updated. Only IDs that
// `readPeople` has just returned may come here, or a person would be made.
export const updatePeople = async (
  client: PeopleClient,
  people: PersonScore[],
  retryDelaysMs: readonly number[],
): Promise<void> => {
  await withRetry(
    async () =>
      client.mutation({
        createPeople: {
          __args: { data: people, upsert: true },
          id: true,
        },
      }),
    { delaysMs: retryDelaysMs, isRetryable: isTemporary },
  );
};
