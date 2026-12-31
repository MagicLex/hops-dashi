import { type Settings } from 'src/sync/types';

export type SettingsResult =
  | { status: 'ready'; settings: Settings }
  | { status: 'missing' }
  | { status: 'invalid'; reason: string };

export const readSettings = (
  env: Record<string, string | undefined> = process.env,
): SettingsResult => {
  const rawAddress = env.HOPS_DASHI_ADDRESS?.trim() ?? '';
  const token = env.HOPS_DASHI_TOKEN?.trim() ?? '';

  if (rawAddress === '' || token === '') {
    return { status: 'missing' };
  }

  let url: URL;

  try {
    url = new URL(rawAddress);
  } catch {
    return {
      status: 'invalid',
      reason: 'The address must be a full one, such as https://dashi.example.com.',
    };
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return {
      status: 'invalid',
      reason: 'The address must start with https:// or http://.',
    };
  }

  if (url.username !== '' || url.password !== '') {
    return {
      status: 'invalid',
      reason: 'The address must not hold a user name or a password.',
    };
  }

  return {
    status: 'ready',
    settings: {
      address: `${url.origin}${url.pathname.replace(/\/+$/, '')}`,
      token,
    },
  };
};
