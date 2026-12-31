import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FakeHopsDashi, TOKEN } from 'src/sync/__tests__/fake-hops-dashi';
import { checkConnection } from 'src/sync/check-connection';
import { readSettings } from 'src/sync/read-settings';

let dashi: FakeHopsDashi;

beforeEach(async () => {
  dashi = new FakeHopsDashi();
  await dashi.start();
});

afterEach(() => dashi.stop());

describe('checkConnection', () => {
  it('should be fine when address and token fit', async () => {
    await expect(
      checkConnection({
        HOPS_DASHI_ADDRESS: `${dashi.address}/`,
        HOPS_DASHI_TOKEN: TOKEN,
      }),
    ).resolves.toEqual({ status: 'OK' });
  });

  it('should ask for the settings when they are missing', async () => {
    await expect(checkConnection({})).resolves.toMatchObject({
      status: 'WARNING',
      title: 'hops-dashi is not connected',
    });
  });

  it('should name a wrong token', async () => {
    await expect(
      checkConnection({
        HOPS_DASHI_ADDRESS: dashi.address,
        HOPS_DASHI_TOKEN: 'not-the-token',
      }),
    ).resolves.toMatchObject({
      status: 'ERROR',
      title: 'The hops-dashi token is wrong',
    });
  });
});

describe('readSettings', () => {
  it.each(['dashi.example.com', 'ftp://dashi.example.com', 'javascript:alert(1)', 'https://user:word@dashi.example.com'])(
    'should refuse the address %s',
    (address) => {
      expect(
        readSettings({ HOPS_DASHI_ADDRESS: address, HOPS_DASHI_TOKEN: TOKEN })
          .status,
      ).toBe('invalid');
    },
  );

  it('should keep a folder and drop the last slash and the query', () => {
    expect(
      readSettings({
        HOPS_DASHI_ADDRESS: ' https://example.com/dashi/?a=1 ',
        HOPS_DASHI_TOKEN: TOKEN,
      }),
    ).toEqual({
      status: 'ready',
      settings: { address: 'https://example.com/dashi', token: TOKEN },
    });
  });
});
