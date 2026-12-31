import { type PeopleClient } from 'src/sync/people-repository';
import { type PersonScore } from 'src/sync/person-score';
import { type SyncStore } from 'src/sync/sync-scores';
import { personId } from 'src/sync/__tests__/fake-hops-dashi';

// Twenty's people in memory. As the real one does, an upsert makes a person
// that is not there, and JSON comes back with its keys in another order.
export class FakeTwenty {
  people = new Map<string, PersonScore>();
  writes: PersonScore[][] = [];
  reads: string[][] = [];
  failWrite: (writeNumber: number) => Error | undefined = () => undefined;

  private writeCalls = 0;

  constructor(numberOfPeople: number) {
    for (let number = 1; number <= numberOfPeople; number += 1) {
      const id = personId(number);

      this.people.set(id, {
        id,
        dashiScore: null,
        dashiScoreState: null,
        dashiFirstReason: null,
        dashiLastSeenAt: null,
        dashiLink: { primaryLinkUrl: null, primaryLinkLabel: null },
        dashiDetails: null,
      });
    }
  }

  get client(): PeopleClient {
    return {
      query: async (request: any) => {
        const ids: string[] = request.people.__args.filter.id.in;

        this.reads.push(ids);

        return {
          people: {
            edges: ids
              .filter((id) => this.people.has(id))
              .map((id) => ({ node: structuredClone(this.people.get(id)) })),
          },
        };
      },
      mutation: async (request: any) => {
        const { data, upsert } = request.createPeople.__args;
        const failure = this.failWrite((this.writeCalls += 1));

        if (failure !== undefined) {
          throw failure;
        }

        if (upsert !== true || data.length > 200) {
          throw new Error('Twenty would refuse this call');
        }

        this.writes.push(structuredClone(data));

        for (const person of data as PersonScore[]) {
          this.people.set(person.id, {
            ...structuredClone(person),
            dashiDetails: Object.fromEntries(
              Object.entries(person.dashiDetails as object).reverse(),
            ),
          });
        }

        return { createPeople: data.map(({ id }: PersonScore) => ({ id })) };
      },
    } as unknown as PeopleClient;
  }
}

export class FakeStore implements SyncStore {
  values = new Map<string, unknown>();

  get = async <TValue>(key: string): Promise<TValue | null> =>
    (this.values.get(key) as TValue | undefined) ?? null;

  set = async <TValue>(key: string, value: TValue): Promise<void> => {
    this.values.set(key, value);
  };
}
