import { STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';
import { describe, expect, it } from 'vitest';

import application from 'src/application-config';
import role from 'src/default-role';
import details from 'src/fields/details-on-person.field';
import firstReason from 'src/fields/first-reason-on-person.field';
import lastSeen from 'src/fields/last-seen-on-person.field';
import link from 'src/fields/link-on-person.field';
import score from 'src/fields/score-on-person.field';
import scoreState from 'src/fields/score-state-on-person.field';
import syncScores from 'src/logic-functions/sync-scores';

const PERSON = STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier;

describe('entities', () => {
  it.each([score, scoreState, firstReason, lastSeen, link, details])(
    'should keep field $config.name out of the audit log and read-only',
    ({ success, errors, config }) => {
      expect(errors ?? []).toEqual([]);
      expect(success).toBe(true);
      expect(config).toMatchObject({
        objectUniversalIdentifier: PERSON,
        isAuditLogged: false,
        isUIEditable: false,
        isNullable: true,
      });
    },
  );

  it('should read and update people alone, and never make or delete one', () => {
    expect(role.config).toMatchObject({
      canUpdateAllSettings: false,
      permissionFlagUniversalIdentifiers: [],
      recordsPermissions: {
        canReadAllRecords: false,
        canCreateAllRecords: false,
        canUpdateAllRecords: false,
        canSoftDeleteAllRecords: false,
        canDestroyAllRecords: false,
        objects: [
          {
            objectUniversalIdentifier: PERSON,
            canReadAllRecords: true,
            canCreateAllRecords: false,
            canUpdateAllRecords: true,
            canSoftDeleteAllRecords: false,
            canDestroyAllRecords: false,
          },
        ],
      },
    });
  });

  it('should keep the token secret', () => {
    expect(application.config.applicationVariables).toMatchObject({
      HOPS_DASHI_ADDRESS: { isSecret: false },
      HOPS_DASHI_TOKEN: { isSecret: true },
    });
  });

  it('should run every hour', () => {
    expect(syncScores.config.cronTriggerSettings?.pattern).toBe('0 * * * *');
  });
});
