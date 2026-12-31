import { shouldReplace } from 'src/sync/choose-row';
import { fetchScorePage } from 'src/sync/fetch-score-page';
import {
  PEOPLE_BATCH_SIZE,
  type PeopleClient,
  readPeople,
  updatePeople,
} from 'src/sync/people-repository';
import {
  isSameScore,
  type PersonScore,
  toPersonScore,
  toRankable,
} from 'src/sync/person-score';
import {
  type ScorePage,
  type ScoreRow,
  type Settings,
} from 'src/sync/types';
import { DEFAULT_RETRY_DELAYS_MS } from 'src/sync/with-retry';

export const SYNC_MARK_KEY = 'score-sync';

const BEGINNING = '1970-01-01T00:00:00.000Z';

// Asking again for the last hour costs little, and catches rows that were
// still being written when the run before this one read.
const OVERLAP_MS = 60 * 60 * 1_000;

export type SyncMark = { address: string; since: string };

export type SyncStore = {
  get: <TValue>(key: string) => Promise<TValue | null>;
  set: <TValue>(key: string, value: TValue) => Promise<void>;
};

export type SyncCounts = {
  pages: number;
  rows: number;
  updated: number;
  unchanged: number;
  notInTwenty: number;
  unreadableRows: number;
};

const toMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const describeCounts = (counts: SyncCounts): string =>
  `${counts.pages} pages, ${counts.rows} scores: ${counts.updated} people updated, ${counts.unchanged} unchanged, ${counts.notInTwenty} not in Twenty, ${counts.unreadableRows} rows unreadable`;

const writeRows = async ({
  rows,
  address,
  client,
  counts,
  retryDelaysMs,
}: {
  rows: ScoreRow[];
  address: string;
  client: PeopleClient;
  counts: SyncCounts;
  retryDelaysMs: readonly number[];
}): Promise<string[]> => {
  const failures: string[] = [];

  for (let start = 0; start < rows.length; start += PEOPLE_BATCH_SIZE) {
    const batch = rows.slice(start, start + PEOPLE_BATCH_SIZE);

    try {
      const people = await readPeople(
        client,
        batch.map(({ personId }) => personId),
        retryDelaysMs,
      );
      const changed: PersonScore[] = [];
      let unchanged = 0;
      let notInTwenty = 0;

      for (const row of batch) {
        const stored = people.get(row.personId);

        if (stored === undefined) {
          notInTwenty += 1;
          continue;
        }

        const wanted = toPersonScore(row, address);

        if (
          shouldReplace(toRankable(stored), row) &&
          !isSameScore(stored, wanted)
        ) {
          changed.push(wanted);
        } else {
          unchanged += 1;
        }
      }

      if (changed.length > 0) {
        await updatePeople(client, changed, retryDelaysMs);
      }

      counts.updated += changed.length;
      counts.unchanged += unchanged;
      counts.notInTwenty += notInTwenty;
    } catch (error) {
      failures.push(
        `Twenty did not take a batch of ${batch.length} people: ${toMessage(error)}`,
      );
    }
  }

  return failures;
};

export const syncScores = async ({
  settings,
  client,
  store,
  retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
}: {
  settings: Settings;
  client: PeopleClient;
  store: SyncStore;
  retryDelaysMs?: readonly number[];
}): Promise<SyncCounts> => {
  const mark = await store.get<SyncMark>(SYNC_MARK_KEY);
  const since = mark?.address === settings.address ? mark.since : BEGINNING;
  const counts: SyncCounts = {
    pages: 0,
    rows: 0,
    updated: 0,
    unchanged: 0,
    notInTwenty: 0,
    unreadableRows: 0,
  };
  const failures: string[] = [];
  const chosenRows = new Map<string, ScoreRow>();
  const openedPages = new Set<string>();
  let newestScoredAt = 0;
  let next: string | null = null;

  do {
    let page: ScorePage;

    try {
      page = await fetchScorePage({ settings, since, next, retryDelaysMs });
    } catch (error) {
      failures.push(`Page ${counts.pages + 1}: ${toMessage(error)}`);
      break;
    }

    counts.pages += 1;
    counts.rows += page.rows.length;
    counts.unreadableRows += page.skippedRows;

    const touchedPeople = new Set<string>();

    for (const row of page.rows) {
      newestScoredAt = Math.max(newestScoredAt, Date.parse(row.scoredAt));

      if (shouldReplace(chosenRows.get(row.personId), row)) {
        chosenRows.set(row.personId, row);
        touchedPeople.add(row.personId);
      }
    }

    failures.push(
      ...(await writeRows({
        rows: [...touchedPeople].map(
          (personId) => chosenRows.get(personId) as ScoreRow,
        ),
        address: settings.address,
        client,
        counts,
        retryDelaysMs,
      })),
    );

    next = page.next;

    if (next !== null) {
      if (openedPages.has(next)) {
        failures.push('hops-dashi named the same next page twice.');
        break;
      }

      openedPages.add(next);
    }
  } while (next !== null);

  // The mark moves only after a complete run. Until then the next run asks for
  // the same time again, and writes only what is still missing.
  if (failures.length > 0) {
    throw new Error(
      `The scores are incomplete, and the next run asks for them again. ${failures.slice(0, 3).join(' ')} So far: ${describeCounts(counts)}.`,
    );
  }

  if (newestScoredAt > 0) {
    const nextSince = new Date(
      Math.max(newestScoredAt - OVERLAP_MS, Date.parse(since)),
    ).toISOString();

    if (mark?.address !== settings.address || nextSince !== mark.since) {
      await store.set<SyncMark>(SYNC_MARK_KEY, {
        address: settings.address,
        since: nextSince,
      });
    }
  }

  return counts;
};
