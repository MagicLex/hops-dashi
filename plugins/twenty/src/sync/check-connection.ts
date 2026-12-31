import { type ApplicationHealthCheckResult } from 'twenty-sdk/define';

import {
  fetchScorePage,
  ScoresError,
  type ScoresErrorKind,
} from 'src/sync/fetch-score-page';
import { readSettings } from 'src/sync/read-settings';

const TITLES: Record<ScoresErrorKind, string> = {
  wrong_token: 'The hops-dashi token is wrong',
  switched_off: 'hops-dashi gives no scores yet',
  redirected: 'The hops-dashi address is not the final one',
  unavailable: 'hops-dashi cannot be reached',
  bad_answer: 'This address is not hops-dashi',
};

export const checkConnection = async (
  env: Record<string, string | undefined> = process.env,
): Promise<ApplicationHealthCheckResult> => {
  const result = readSettings(env);

  if (result.status === 'missing') {
    return {
      status: 'WARNING',
      title: 'hops-dashi is not connected',
      description:
        'Enter the address of hops-dashi and its token in the settings of this app.',
    };
  }

  if (result.status === 'invalid') {
    return {
      status: 'ERROR',
      title: 'The hops-dashi address is not valid',
      description: result.reason,
    };
  }

  try {
    // Nothing is newer than now, so the answer is as good as empty.
    await fetchScorePage({
      settings: result.settings,
      since: new Date().toISOString(),
      next: null,
      retryDelaysMs: [],
    });

    return { status: 'OK' };
  } catch (error) {
    if (!(error instanceof ScoresError)) {
      throw error;
    }

    return {
      status: 'ERROR',
      title: TITLES[error.kind],
      description: error.message,
    };
  }
};
