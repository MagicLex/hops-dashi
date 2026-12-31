import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';

export const TOKEN = 'token-for-tests';

export type ContractRow = {
  person_id: string;
  recipe: string;
  state: string;
  score: number | null;
  reasons: { text: string; effect: number }[];
  last_seen: string | null;
  scored_at: string;
  path: string;
};

export const personId = (number: number): string =>
  `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

export const contractRow = (
  number: number,
  changes: Partial<ContractRow> = {},
): ContractRow => ({
  person_id: personId(number),
  recipe: 'account_returns',
  state: 'trial',
  score: 0.31,
  reasons: [
    { text: 'Read the pricing page twice', effect: 0.12 },
    { text: 'No visit for 20 days', effect: -0.04 },
  ],
  last_seen: '2026-01-31T10:00:00Z',
  scored_at: '2026-01-31T11:00:00Z',
  path: `/?person=${personId(number)}`,
  ...changes,
});

// hops-dashi's own `next` is base64url too, and says nothing to the reader.
export const toAfter = (position: number): string =>
  Buffer.from(String(position)).toString('base64url');

const fromAfter = (after: string | null): number =>
  after === null ? 0 : Number(Buffer.from(after, 'base64url').toString()) || 0;

// A local server that answers GET /api/plugin/scores as docs/contract.md says.
export class FakeHopsDashi {
  rows: unknown[] = [];
  pageSize = 500;
  token: string | null = TOKEN;
  requests: { url: URL; authorization: string | undefined }[] = [];
  // Set to answer a request in another way than the contract says.
  intercept: (
    requestNumber: number,
    url: URL,
  ) =>
    | { status: number; headers?: Record<string, string>; body?: unknown }
    | undefined = () => undefined;
  toNext: (position: number) => unknown = toAfter;

  private server: Server | null = null;

  get address(): string {
    const { port } = this.server?.address() as AddressInfo;

    return `http://127.0.0.1:${port}`;
  }

  async start(): Promise<void> {
    this.server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', this.address);
      const send = (
        status: number,
        body: unknown,
        headers: Record<string, string> = {},
      ) => {
        response.writeHead(status, {
          'Content-Type': 'application/json',
          ...headers,
        });
        response.end(typeof body === 'string' ? body : JSON.stringify(body));
      };

      this.requests.push({ url, authorization: request.headers.authorization });

      const other = this.intercept(this.requests.length, url);

      if (other !== undefined) {
        return send(other.status, other.body ?? {}, other.headers);
      }

      if (url.pathname !== '/api/plugin/scores' || this.token === null) {
        return send(404, { error: 'not found' });
      }

      if (request.headers.authorization !== `Bearer ${this.token}`) {
        return send(401, { error: 'wrong token' });
      }

      const since = Date.parse(url.searchParams.get('since') ?? '');
      const rows = this.rows.filter((row) => {
        const time = Date.parse((row as ContractRow | null)?.scored_at ?? '');

        return Number.isNaN(time) || time > since;
      });
      const start = fromAfter(url.searchParams.get('after'));
      const end = start + this.pageSize;

      return send(200, {
        rows: rows.slice(start, end),
        next: end < rows.length ? this.toNext(end) : null,
      });
    });

    await new Promise<void>((resolve) =>
      this.server?.listen(0, '127.0.0.1', resolve),
    );
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise((resolve) => this.server?.close(resolve));
  }
}
