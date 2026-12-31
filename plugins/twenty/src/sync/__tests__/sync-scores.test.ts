import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  contractRow,
  FakeHopsDashi,
  personId,
  TOKEN,
} from 'src/sync/__tests__/fake-hops-dashi';
import { FakeStore, FakeTwenty } from 'src/sync/__tests__/fake-twenty';
import { SYNC_MARK_KEY, syncScores } from 'src/sync/sync-scores';

let dashi: FakeHopsDashi;
let store: FakeStore;

const run = (twenty: FakeTwenty, changes: { token?: string } = {}) =>
  syncScores({
    settings: { address: dashi.address, token: changes.token ?? TOKEN },
    client: twenty.client,
    store,
    retryDelaysMs: [1, 1],
  });

const rows = (count: number) =>
  Array.from({ length: count }, (_, index) => contractRow(index + 1));

beforeEach(async () => {
  dashi = new FakeHopsDashi();
  store = new FakeStore();
  await dashi.start();
});

afterEach(() => dashi.stop());

describe('syncScores', () => {
  it('should write the scores of two pages', async () => {
    const twenty = new FakeTwenty(3);

    dashi.rows = rows(3);
    dashi.pageSize = 2;

    const counts = await run(twenty);

    expect(counts).toEqual({
      pages: 2,
      rows: 3,
      updated: 3,
      unchanged: 0,
      notInTwenty: 0,
      unreadableRows: 0,
    });
    expect(dashi.requests).toHaveLength(2);
    expect(
      dashi.requests.every(
        ({ authorization }) => authorization === `Bearer ${TOKEN}`,
      ),
    ).toBe(true);
    expect(twenty.people.get(personId(3))).toMatchObject({
      dashiScore: 0.31,
      dashiScoreState: 'TRIAL',
      dashiFirstReason: 'Read the pricing page twice',
      dashiLastSeenAt: '2026-01-31T10:00:00.000Z',
      dashiLink: {
        primaryLinkUrl: `${dashi.address}/?person=${personId(3)}`,
      },
      dashiDetails: { recipe: 'account_returns' },
    });
  });

  it('should write nothing on a second run, and ask only for what is new', async () => {
    const twenty = new FakeTwenty(3);

    dashi.rows = rows(3);
    await run(twenty);
    twenty.writes = [];

    const counts = await run(twenty);

    expect(counts).toMatchObject({ updated: 0, unchanged: 3 });
    expect(twenty.writes).toEqual([]);
    expect(twenty.people.size).toBe(3);
    expect(dashi.requests[1].url.searchParams.get('since')).toBe(
      '2026-01-31T10:00:00.000Z',
    );
  });

  it('should write only the person whose score moved', async () => {
    const twenty = new FakeTwenty(3);

    dashi.rows = rows(3);
    await run(twenty);
    twenty.writes = [];
    dashi.rows = [1, 2, 3].map((number) =>
      contractRow(number, {
        scored_at: '2026-02-01T11:00:00Z',
        score: number === 2 ? 0.4 : 0.31,
      }),
    );

    await run(twenty);

    expect(twenty.writes.flat().map(({ id }) => id)).toEqual([personId(2)]);
  });

  it('should stop at a wrong token without a retry and without naming it', async () => {
    const twenty = new FakeTwenty(1);

    dashi.rows = rows(1);

    const error = await run(twenty, { token: 'not-the-token' }).catch(
      (reason: Error) => reason,
    );

    expect(String(error)).toContain('refused the token');
    expect(String(error)).not.toContain('not-the-token');
    expect(dashi.requests).toHaveLength(1);
    expect(twenty.reads).toEqual([]);
    expect(store.values.size).toBe(0);
  });

  it('should say that hops-dashi has no token set', async () => {
    dashi.token = null;

    await expect(run(new FakeTwenty(1))).rejects.toThrow(
      'its plug-in token is not set',
    );
    expect(dashi.requests).toHaveLength(1);
  });

  it('should accept an empty answer', async () => {
    const twenty = new FakeTwenty(1);

    await expect(run(twenty)).resolves.toMatchObject({
      pages: 1,
      rows: 0,
      updated: 0,
    });
    expect(twenty.reads).toEqual([]);
    expect(store.values.size).toBe(0);
  });

  it('should not make a person that Twenty does not have', async () => {
    const twenty = new FakeTwenty(1);

    dashi.rows = rows(2);

    await expect(run(twenty)).resolves.toMatchObject({
      updated: 1,
      notInTwenty: 1,
    });
    expect([...twenty.people.keys()]).toEqual([personId(1)]);
  });

  it('should keep the first page when the second fails, and finish next time', async () => {
    const twenty = new FakeTwenty(4);

    dashi.rows = rows(4);
    dashi.pageSize = 2;
    dashi.intercept = (_, url) =>
      url.searchParams.has('cursor') ? { status: 500 } : undefined;

    await expect(run(twenty)).rejects.toThrow('Page 2');
    // One request for page 1, then page 2 and its two retries.
    expect(dashi.requests).toHaveLength(4);
    expect(twenty.writes.flat()).toHaveLength(2);
    expect(store.values.has(SYNC_MARK_KEY)).toBe(false);

    dashi.intercept = () => undefined;
    twenty.writes = [];

    await expect(run(twenty)).resolves.toMatchObject({
      updated: 2,
      unchanged: 2,
    });
    expect(twenty.writes.flat().map(({ id }) => id)).toEqual([
      personId(3),
      personId(4),
    ]);
  });

  it('should try again when hops-dashi is busy for a moment', async () => {
    const twenty = new FakeTwenty(1);

    dashi.rows = rows(1);
    dashi.intercept = (requestNumber) =>
      requestNumber === 1 ? { status: 503 } : undefined;

    await expect(run(twenty)).resolves.toMatchObject({ updated: 1 });
    expect(dashi.requests).toHaveLength(2);
  });

  it('should go on after a batch that Twenty refuses', async () => {
    const twenty = new FakeTwenty(450);

    dashi.rows = rows(450);
    twenty.failWrite = (writeNumber) =>
      writeNumber === 1 ? new Error('Invalid value') : undefined;

    await expect(run(twenty)).rejects.toThrow('a batch of 200 people');
    expect(twenty.writes.map((batch) => batch.length)).toEqual([200, 50]);
    expect(store.values.has(SYNC_MARK_KEY)).toBe(false);

    await expect(run(twenty)).resolves.toMatchObject({
      updated: 200,
      unchanged: 250,
    });
    expect(twenty.people.size).toBe(450);
  });

  it('should wait and try again when Twenty limits the rate', async () => {
    const twenty = new FakeTwenty(1);

    dashi.rows = rows(1);
    twenty.failWrite = (writeNumber) =>
      writeNumber === 1 ? new Error('429 Too Many Requests') : undefined;

    await expect(run(twenty)).resolves.toMatchObject({ updated: 1 });
  });

  it.each([[[0, 1]], [[1, 0]]])(
    'should show the live score of a person with two, in the order %j',
    async (order) => {
      const twenty = new FakeTwenty(1);
      const both = [
        contractRow(1, { recipe: 'deal_won', state: 'live', score: 0.7 }),
        contractRow(1, { scored_at: '2026-01-31T11:00:05Z' }),
      ];

      dashi.rows = order.map((index) => both[index]);
      dashi.pageSize = 1;
      await run(twenty);

      expect(twenty.people.get(personId(1))).toMatchObject({
        dashiScore: 0.7,
        dashiScoreState: 'LIVE',
      });

      twenty.writes = [];
      await run(twenty);
      expect(twenty.people.get(personId(1))?.dashiScoreState).toBe('LIVE');
    },
  );

  it('should store no score when there are too few cases', async () => {
    const twenty = new FakeTwenty(1);

    dashi.rows = [contractRow(1, { state: 'too_few', score: 0.5 })];
    await run(twenty);

    expect(twenty.people.get(personId(1))).toMatchObject({
      dashiScore: null,
      dashiScoreState: 'TOO_FEW',
      dashiLastSeenAt: '2026-01-31T10:00:00.000Z',
    });
  });

  it('should leave out rows that it cannot read', async () => {
    const twenty = new FakeTwenty(1);

    dashi.rows = [
      null,
      contractRow(1, { person_id: 'not-an-id' }),
      contractRow(1, { score: 31 }),
      contractRow(1, { state: 'unheard-of' }),
      contractRow(1),
    ];

    await expect(run(twenty)).resolves.toMatchObject({
      updated: 1,
      unreadableRows: 4,
    });
  });

  it('should write new links once the address changes', async () => {
    const twenty = new FakeTwenty(1);

    dashi.rows = rows(1);
    store.values.set(SYNC_MARK_KEY, {
      address: 'https://old.example.com',
      since: '2030-01-01T00:00:00.000Z',
    });

    await expect(run(twenty)).resolves.toMatchObject({ updated: 1 });
    expect(store.values.get(SYNC_MARK_KEY)).toEqual({
      address: dashi.address,
      since: '2026-01-31T10:00:00.000Z',
    });
  });

  it.each([
    [
      'a path',
      (position: number) =>
        `/api/plugin/scores?since=1970-01-01T00:00:00Z&cursor=${position}`,
    ],
    [
      'a full address',
      (position: number, url: URL) =>
        `${url.origin}/api/plugin/scores?since=1970-01-01T00:00:00Z&cursor=${position}`,
    ],
  ])('should follow a next page given as %s', async (_, toNext) => {
    const twenty = new FakeTwenty(3);

    dashi.rows = rows(3);
    dashi.pageSize = 2;
    dashi.toNext = toNext;

    await expect(run(twenty)).resolves.toMatchObject({ pages: 2, updated: 3 });
  });

  it('should never send the token to another host', async () => {
    const stranger = new FakeHopsDashi();

    await stranger.start();

    try {
      dashi.rows = rows(2);
      dashi.pageSize = 1;
      dashi.toNext = () => `${stranger.address}/api/plugin/scores`;
      await expect(run(new FakeTwenty(2))).rejects.toThrow('another host');

      dashi.intercept = () => ({
        status: 302,
        headers: { Location: `${stranger.address}/api/plugin/scores` },
      });
      await expect(run(new FakeTwenty(2))).rejects.toThrow('forwards');
      expect(stranger.requests).toEqual([]);
    } finally {
      await stranger.stop();
    }
  });

  it('should stop when the same next page is named again', async () => {
    dashi.rows = rows(3);
    dashi.pageSize = 1;
    dashi.toNext = () => '1';

    await expect(run(new FakeTwenty(3))).rejects.toThrow('twice');
  });

  it('should refuse an answer that is no list of scores', async () => {
    dashi.intercept = () => ({ status: 200, body: '<html></html>' });

    await expect(run(new FakeTwenty(1))).rejects.toThrow('no list of scores');
  });
});
