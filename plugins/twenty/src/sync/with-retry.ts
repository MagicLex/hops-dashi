export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [
  2_000, 8_000, 30_000,
];

const MAX_WAIT_MS = 60_000;

type RetryOptions = {
  delaysMs: readonly number[];
  isRetryable: (error: unknown) => boolean;
  getRequestedWaitMs?: (error: unknown) => number | undefined;
};

export const withRetry = async <TResult>(
  run: () => Promise<TResult>,
  { delaysMs, isRetryable, getRequestedWaitMs }: RetryOptions,
): Promise<TResult> => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= delaysMs.length || !isRetryable(error)) {
        throw error;
      }

      const waitMs = Math.min(
        Math.max(delaysMs[attempt], getRequestedWaitMs?.(error) ?? 0),
        MAX_WAIT_MS,
      );

      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
};
