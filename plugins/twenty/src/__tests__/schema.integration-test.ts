import { CoreApiClient } from 'twenty-client-sdk/core';
import { MetadataApiClient } from 'twenty-client-sdk/metadata';
import { APPLICATION_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';
import { PERSON_SCORE_SELECTION } from 'src/sync/person-score';
import { describe, expect, it } from 'vitest';

describe('App installation', () => {
  it('should find the installed app in the applications list', async () => {
    const client = new MetadataApiClient();

    const result = await client.query({
      findManyApplications: {
        id: true,
        name: true,
        universalIdentifier: true,
      },
    });

    const app = result.findManyApplications.find(
      (a: { universalIdentifier: string }) =>
        a.universalIdentifier === APPLICATION_UNIVERSAL_IDENTIFIER,
    );

    expect(app).toBeDefined();
  });
});

describe('Person', () => {
  it('should have the fields of the app', async () => {
    const client = new CoreApiClient();

    const result = await client.query({
      people: {
        __args: { first: 1 },
        edges: { node: PERSON_SCORE_SELECTION },
      },
    });

    expect(Array.isArray(result.people?.edges)).toBe(true);
  });
});
