![hops-dashi](identity/header.svg)

hops-dashi joins [Umami](https://github.com/umami-software/umami) (what people do on your site) with [Twenty](https://github.com/twentyhq/twenty) (who they are), and says each morning whom to contact and why. It runs on [Hopsworks](https://www.hopsworks.ai), for any team that has both.

Dashi is the broth that umami comes from: two ingredients, one clear stock.

## What it does

| View | Question |
|---|---|
| **Today** | Which new contacts were seen on day one and not since? Mark each as done or for later. |
| **People** | Who is active, who stopped, who has an open deal? |
| **Traffic** | Which sources bring people that you know, and which bring won deals? |
| **Score** | Will this deal be won, or this account come back? And how often was that right? |

A score is held against a plain rule, on the newest cases, which it has not seen. It is `live` only when it beats that rule. Otherwise it is `on trial`: it stands beside a row with its hit rate and orders no list.

## How it works

```mermaid
flowchart TB
  U[(Umami, Postgres)] -->|read only| S[Job: sync]
  T[(Twenty, REST API)] -->|read only| S
  S --> D[(People, links, touches, deals, traffic)]
  D --> R[Job: score]
  R --> C[(Scores and their hit rates)]
  D --> A[hops-dashi, the interface]
  C --> A
  A -->|link and scores| PT[Twenty app]
  PU[Button in Umami] -->|link| A
```

A person is matched when your site passes Umami an ID that Twenty holds too:

```js
umami.identify(account.id);
```

`match_field` in the settings names the field of a Twenty person with that ID. Without `identify()` nobody can be matched.

## Try it on example data

You need a Hopsworks project, Python with the `hopsworks` library, and its `hops` command line, logged in. The example is an invented firm with 1,200 contacts.

```bash
python demo/make_demo.py                     # makes the tables dashi_demo_*
python scorer/score.py --prefix dashi_demo   # trains, tests and scores
hops app deploy hops-dashi apps/hops-dashi   # the interface reads dashi_demo when it has no settings
```

## Run it on your own

1. Make a user for Umami's Postgres that can only read:

   ```sql
   CREATE USER hops_dashi PASSWORD '...';
   GRANT USAGE ON SCHEMA public TO hops_dashi;
   GRANT SELECT ON website, session, session_data, website_event TO hops_dashi;
   ```

2. Make an API key in Twenty that can read people, companies and opportunities.
3. In Hopsworks, add a data source for each: Postgres for Umami, and REST with a bearer token for Twenty, its base URL ending in `/rest/`. The keys stay there.
4. Copy `dashi.config.example.json` to `dashi.config.json` and fill it in. Git ignores that file. [docs/contract.md](docs/contract.md) explains each setting.
5. Make the two jobs and run them:

   ```bash
   python sync/jobs.py
   hops job run dashi-sync --wait
   hops job run dashi-score --wait
   ```

6. Copy `dashi.config.json` into `apps/hops-dashi/` and deploy the interface as above.

To refresh it every morning, give the sync a schedule, and the score one after it:

```bash
hops job schedule set dashi-sync "0 0 5 * * ?"
hops job schedule set dashi-score "0 0 6 * * ?"
```

## Add-ons

- **[Umami](plugins/umami/)**: a small patch that puts an "Open in CRM" button on a visitor's profile. It works with any CRM. It is not part of Umami yet.
- **[Twenty](plugins/twenty/)**: an app that shows the score, its reasons and the last visit on a person. It is tested against a stand-in for Twenty and has not run inside a Twenty yet. It needs the project secret `dashi_plugin_token`; without it the interface gives out no scores.

## Your own score

A recipe is one file in [scorer/recipes](scorer/recipes/): its question, its outcome, its features, the plain rule to beat and the least data that it needs. The scorer runs the first one that has enough.

| Recipe | Needs |
|---|---|
| `deal_won` | 50 won and 50 lost deals that are linked to people |
| `account_returns` | 300 accounts with 15 days behind them, 50 of which came back |

## Privacy

- hops-dashi only reads Umami and Twenty. The Twenty app writes to its own fields and nowhere else.
- E-mail addresses are not kept in its tables, only their kind: work, free, study or none.
- Umami sees only the sites that it is on. So the lists say "not seen since", never "left".
- Names and visits of people are personal data. Give the interface only to those who may see them, and check that your privacy notice covers joining the two.

## Files

| Folder | What |
|---|---|
| [apps/hops-dashi](apps/hops-dashi/) | the interface, a Node.js app |
| [sync](sync/) | reads Umami and Twenty, writes the tables |
| [scorer](scorer/) | the recipes, the training, the test and the scores |
| [demo](demo/) | makes the example data |
| [plugins](plugins/) | the add-ons for Umami and Twenty |
| [identity](identity/) | the mark, the colours and their rules |
| [docs/contract.md](docs/contract.md) | tables, settings, links and the route for the add-ons |
| [tests](tests/) | `python -m pytest tests` |

## Licence

[MIT](LICENSE). hops-dashi is not made or endorsed by Umami or Twenty.

<p><img src=".github/hopsable.svg" alt="Hopsable" height="28"></p>
