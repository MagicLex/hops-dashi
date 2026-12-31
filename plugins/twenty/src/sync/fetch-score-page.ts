import { parseScorePage } from 'src/sync/parse-score-page';
import { type ScorePage, type Settings } from 'src/sync/types';
import { withRetry } from 'src/sync/with-retry';

const REQUEST_TIMEOUT_MS = 30_000;

export type ScoresErrorKind =
  | 'wrong_token'
  | 'switched_off'
  | 'redirected'
  | 'unavailable'
  | 'bad_answer';

export class ScoresError extends Error {
  readonly kind: ScoresErrorKind;
  readonly retryAfterMs?: number;

  constructor(kind: ScoresErrorKind, message: string, retryAfterMs?: number) {
    super(message);
    this.name = 'ScoresError';
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

// `next` may be a cursor, a path or a full address. The token goes along with
// the request, so an address on another host is refused.
export const buildPageUrl = (
  address: string,
  since: string,
  next: string | null,
): string => {
  const firstPage = new URL(`${address}/api/plugin/scores`);

  firstPage.searchParams.set('since', since);

  if (next === null) {
    return firstPage.toString();
  }

  if (/^(https?:\/\/|[/?])/i.test(next)) {
    const nextPage = new URL(next, firstPage);

    if (nextPage.origin !== firstPage.origin) {
      throw new ScoresError(
        'bad_answer',
        'hops-dashi named a next page on another host, which was not opened.',
      );
    }

    return nextPage.toString();
  }

  firstPage.searchParams.set('cursor', next);

  return firstPage.toString();
};

const requestPage = async (url: string, token: string): Promise<ScorePage> => {
  let response: Response;

  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new ScoresError('unavailable', 'hops-dashi could not be reached.');
  }

  if (response.status === 401 || response.status === 403) {
    throw new ScoresError('wrong_token', 'hops-dashi refused the token.');
  }

  if (response.status === 404) {
    throw new ScoresError(
      'switched_off',
      'hops-dashi gives no scores at this address: its plug-in token is not set, or the address is wrong.',
    );
  }

  if (response.status >= 300 && response.status < 400) {
    throw new ScoresError(
      'redirected',
      'This address forwards to another one. Enter the address that hops-dashi ends up at.',
    );
  }

  if (response.status === 429 || response.status >= 500) {
    const retryAfterSeconds = Number(response.headers.get('retry-after'));

    throw new ScoresError(
      'unavailable',
      `hops-dashi answered with status ${response.status}.`,
      retryAfterSeconds > 0 ? retryAfterSeconds * 1_000 : undefined,
    );
  }

  if (!response.ok) {
    throw new ScoresError(
      'bad_answer',
      `hops-dashi answered with status ${response.status}.`,
    );
  }

  let text: string;

  try {
    text = await response.text();
  } catch {
    throw new ScoresError('unavailable', 'The answer of hops-dashi broke off.');
  }

  let page: ScorePage | null = null;

  try {
    page = parseScorePage(JSON.parse(text));
  } catch {
    page = null;
  }

  if (page === null) {
    throw new ScoresError(
      'bad_answer',
      'The answer from this address is no list of scores.',
    );
  }

  return page;
};

export const fetchScorePage = ({
  settings,
  since,
  next,
  retryDelaysMs,
}: {
  settings: Settings;
  since: string;
  next: string | null;
  retryDelaysMs: readonly number[];
}): Promise<ScorePage> =>
  withRetry(
    async () =>
      requestPage(buildPageUrl(settings.address, since, next), settings.token),
    {
      delaysMs: retryDelaysMs,
      isRetryable: (error) =>
        error instanceof ScoresError && error.kind === 'unavailable',
      getRequestedWaitMs: (error) =>
        error instanceof ScoresError ? error.retryAfterMs : undefined,
    },
  );
