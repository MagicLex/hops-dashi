import { CoreApiClient } from 'twenty-client-sdk/core';
import { defineLogicFunction } from 'twenty-sdk/define';
import { kv } from 'twenty-sdk/logic-function';

import { SYNC_SCORES_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';
import { readSettings } from 'src/sync/read-settings';
import { describeCounts, syncScores } from 'src/sync/sync-scores';

const handler = async () => {
  const result = readSettings();

  // The health check tells an admin about both, so the timer stays quiet.
  if (result.status !== 'ready') {
    console.log('No scores were read: the settings are not complete.');

    return { status: 'not set up' };
  }

  const counts = await syncScores({
    settings: result.settings,
    client: new CoreApiClient(),
    store: kv,
  });

  console.log(describeCounts(counts));

  return { status: 'done', ...counts };
};

export default defineLogicFunction({
  universalIdentifier: SYNC_SCORES_UNIVERSAL_IDENTIFIER,
  name: 'sync-scores',
  description: 'Reads new scores from hops-dashi and writes them to people.',
  timeoutSeconds: 900,
  handler,
  // Each workspace gets its own minute within the hour.
  cronTriggerSettings: { pattern: '0 * * * *', spreadMs: 60 * 60 * 1_000 },
});
