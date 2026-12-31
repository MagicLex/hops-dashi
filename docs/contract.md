# What the parts of hops-dashi share

hops-dashi joins Umami (what people do on a site) with Twenty (who they are).
It runs on Hopsworks and works for any team that has both.
This file is the one place for names, columns, settings and links. Change it first, then the code.

## Rules

1. Nothing of one team stands in the code, the tests, the docs or a commit: no host, ID, name, address or figure of theirs. A team's settings live in `dashi.config.json`, which git ignores.
2. Keys live in Hopsworks: the two data sources, and a project secret for the plug-in token. Never in a file.
3. E-mail addresses are never copied. Only their kind is kept (`work`, `free`, `study`, `none`). To write to somebody, the user opens the contact in Twenty.
4. hops-dashi only reads Umami and Twenty. The Twenty app writes its own fields inside Twenty.
5. A score says how often it was right, or it is not shown as a score.
6. Times are UTC.

## Folders and who writes them

| Folder | What | Written by |
|---|---|---|
| `docs/contract.md` | this file | main chat |
| `apps/hops-dashi/` | the interface, a Node app | main chat |
| `README.md` | what it is and how to run it | main chat |
| `demo/` | the program that makes the example data, all tables but the two of the scores | main chat |
| `sync/` | reads Umami and Twenty, writes the tables | thread: data and scorer |
| `scorer/` | the recipes, the training and the scoring | thread: data and scorer |
| `tests/` | tests of the two above | thread: data and scorer |
| `dashi.config.example.json` | the settings, with made-up values | thread: data and scorer |
| `plugins/umami/` | the change for Umami, as a patch, with its text | thread: plug-ins |
| `plugins/twenty/` | the Twenty app | thread: plug-ins |
| `identity/` | the mark, the wordmark, the colours, the pictures and their rules | thread: identity |

## Settings

`dashi.config.json`:

```json
{
  "prefix": "dashi",
  "umami": {
    "data_source": "umami_db",
    "sites": ["www.example.com", "app.example.com"],
    "public_url": "https://umami.example.com",
    "bridge_property": null
  },
  "twenty": {
    "data_source": "twenty_crm",
    "public_url": "https://crm.example.com",
    "match_field": "id",
    "won_stages": ["WON"],
    "lost_stages": ["LOST"]
  },
  "quiet": { "new_within_days": 30, "email_kinds": ["work"] }
}
```

- `match_field`: the field of a Twenty person that holds the ID which the site passes to `umami.identify()`. The default is the person's own `id`; many teams use their account ID in a custom field.
- `bridge_property`: a visitor property in Umami that holds the ID of the same person on another site, such as an anonymous website ID that the app passes on. `null` when there is none.

## Tables

Every name starts with the prefix. `dashi_demo` is the example data and `dashi` a team's own. Both have the same columns. All are offline data tables (feature groups), version 1, that SQL can read. A table without rows is made all the same.

**`<prefix>_people`**, key `person_id`, one row per Twenty person who has a match ID

| Column | Type | Meaning |
|---|---|---|
| person_id | string | the person's ID in Twenty |
| match_id | string | the value of `match_field` |
| name | string | as in Twenty, may be empty |
| job_title | string | may be empty |
| company_name | string | may be empty |
| company_employees | bigint | may be empty |
| email_kind | string | `work`, `free`, `study` or `none` |
| country | string | two letters, may be empty |
| source | string | how the contact came into Twenty |
| created_at | timestamp | when the contact was made |
| twenty_url | string | opens the person in Twenty |
| synced_at | timestamp | when this row was read |

**`<prefix>_links`**, key `session_id`, one row per Umami visitor who is a known person

| Column | Type | Meaning |
|---|---|---|
| session_id | string | Umami's session |
| person_id | string | |
| site | string | the site's domain |
| how | string | `id` (the match ID itself) or `bridge` |
| first_seen, last_seen | timestamp | first and last event of the session |
| umami_url | string | opens the visitor in Umami |

**`<prefix>_touches`**, key `event_id`, every page view and event of a known person

| Column | Type | Meaning |
|---|---|---|
| event_id, session_id, visit_id, person_id | string | |
| at | timestamp | |
| site | string | |
| kind | string | `page` or `event` |
| name | string | the event's name, or the page's title |
| path | string | without its query |
| source | string | see Traffic sources |

**`<prefix>_deals`**, key `deal_id`

| Column | Type | Meaning |
|---|---|---|
| deal_id, person_id, name, stage | string | |
| amount | double | |
| currency | string | |
| created_at, closed_at | timestamp | |
| won | boolean | empty while the deal is open |

**`<prefix>_traffic`**, key `day, site, source`, all visitors, known or not

| Column | Type | Meaning |
|---|---|---|
| day | string | `YYYY-MM-DD` |
| site, source | string | |
| visitors | bigint | Umami sessions first seen that day |
| known | bigint | of these, linked to a person |

**`<prefix>_scores`**, key `person_id, recipe`, the newest score only

| Column | Type | Meaning |
|---|---|---|
| person_id, recipe, run_id | string | |
| score | double | 0 to 1, a calibrated chance |
| reasons | string | JSON, at most 3: `[{"text": "Opened billing on day one", "effect": 0.12}]`, effect in points of chance, signed |
| scored_at | timestamp | |

**`<prefix>_score_runs`**, key `run_id`, kept for good

| Column | Type | Meaning |
|---|---|---|
| run_id, recipe, model_name | string | |
| model_version | bigint | |
| scored_at | timestamp | |
| state | string | `live`, `trial` or `too_few` |
| train_rows, train_positive, test_rows, test_positive | bigint | |
| auc, auc_low, auc_high | double | on the newest part, with its 95% interval |
| top_rows, top_hits | bigint | the best fifth of the test part, and how many of them were right |
| baseline_name | string | the plain rule that it is held against |
| baseline_hits | bigint | what that rule finds in as many rows |
| note | string | one plain sentence for the user |

### Traffic sources

`utm_source` when set, else the referrer's domain without `www.`, else `direct`. Lower case. A referrer that is one of the team's own sites counts as `internal`.

## Recipes

A recipe is one file in `scorer/recipes/` with its question, its outcome, its features and the least data it needs. The scorer runs the first one that has enough.

1. `deal_won`: will this open deal be won? Needs 50 won and 50 lost deals that are linked to people.
2. `account_returns`: will this new account come back between day 2 and day 15? Needs 300 accounts with 15 days behind them and 50 that came back. Only what was known at the end of day one may be used.

The newest 30% is the test part. The training part ends early enough that each of its outcomes was known by then.

- `live`: the low end of the AUC interval is above 0.5 and `top_hits` is above `baseline_hits`.
- `trial`: a model exists and one of the two does not hold.
- `too_few`: not enough data, no scores written.

The limits are ours, chosen so that a score is not shown on a handful of cases. They stand in the recipe and can be changed.

## The daily list

The interface makes it from the tables. The first rule that has rows leads:

1. **Open deals**, when `deal_won` is `live`: by score times amount, the 20 highest. A person has one score, that of the newest open deal, so only that deal stands here.
2. **Went quiet**, always: contacts made within `new_within_days`, of the kinds in `email_kinds`, seen on day one and not since. Newest first. Day one must be over.

A score in the state `trial` stands beside a row, named as a trial with its hit rate, and never sorts the list. What a user marks as done or later is kept in the app's own table.

Umami sees only the sites that it is on. The list says "not seen since", never "left".

## Links into the interface

| Address | Opens |
|---|---|
| `/#today` | the daily list |
| `/?person=<person_id>` | a person, by Twenty's ID |
| `/?umami=<distinct ID>` | the same person, by the ID that Umami holds |
| `/?session=<session_id>` | the same person, by Umami's session |

An ID that nobody has shows "No contact for this visitor yet".

## For the plug-ins

`GET /api/plugin/scores?since=<ISO time>` with `Authorization: Bearer <token>`, at most 500 rows a page, oldest score first. `next` is null on the last page; else it is sent back as `after`, beside the same `since`:

```json
{
  "rows": [
    {
      "person_id": "...",
      "recipe": "account_returns",
      "state": "trial",
      "score": 0.31,
      "reasons": [{ "text": "...", "effect": 0.12 }],
      "last_seen": "2026-01-31T10:00:00Z",
      "scored_at": "2026-01-31T11:00:00Z",
      "path": "/?person=..."
    }
  ],
  "next": null
}
```

The token is the project secret `dashi_plugin_token`. Without that secret the route answers 404. A wrong token gets 401.

- **Umami** gets no code about hops-dashi. The change adds one optional setting, a link template such as `https://dashi.example.com/?umami={distinctId}&session={sessionId}`, and shows it as a button on a visitor's profile. Any CRM can use it. Empty means no button.
- **Twenty** gets an app with its own fields on a person (score, state, reason, last seen) and a panel on the person's page that opens hops-dashi. Its settings are the address of hops-dashi and the token. It pulls the scores on a timer.
