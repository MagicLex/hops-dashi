# Add an optional link from a session to a CRM

Target branch: `dev`

## What

One optional setting, `SESSION_LINK_URL`, holds a link template:

```
SESSION_LINK_URL=https://crm.example.com/visitor?id={distinctId}&session={sessionId}
```

When it is set, a session's profile shows an **Open in CRM** button below the visitor's summary. It opens the filled link in a new tab. Without the setting, nothing changes.

| Placeholder | Value |
|---|---|
| `{distinctId}` | the ID the site passed to `umami.identify()` |
| `{sessionId}` | Umami's session ID |

## Why

Teams that identify their visitors often keep the same people in a CRM, a help desk or an admin page of their own. Today they copy the distinct ID, open the other tool and paste it into a search. A template covers any tool that can be opened by a link, with no integration to maintain.

## How

- The setting is an environment variable, read in `getConfig()` and handed to the page through the existing `ConfigContext`, like `LINKS_URL` and `FAVICON_URL`. It is read when a page is requested, so a Docker image needs no rebuild. There is no database change, no migration and no settings page. That seemed the smallest way for a value that is the same for the whole installation. If you would rather have it per website, the link function stays the same.
- `getSessionLinkUrl()` in `src/lib/session-link.ts` fills the template:
  - Only `http` and `https` are accepted.
  - The host must be written out in the template. Distinct IDs come from the tracked site, so they may fill a path or a query, but never decide where the link goes.
  - Values are encoded with `encodeURIComponent`.
  - If a value that the template needs is missing, or a placeholder is unknown, there is no button.
- The link has `target="_blank"` and `rel="noopener noreferrer"`.
- There is no button on share pages.
- `Open in CRM` is added to `en-US.json`. The other languages fall back to it until the next translation run.

Two things to know:

- Like the rest of the config, the template is part of the page source, on share pages too. It should hold no secret. The visitor's values are not in it.
- For a session with several distinct IDs the API returns none, so a template with `{distinctId}` shows no button there.

The environment variables are documented on umami.is and not in this repository. Suggested text:

> `SESSION_LINK_URL`: Shows a button on a session's profile that opens this address in a new tab. `{distinctId}` and `{sessionId}` are replaced. Example: `https://crm.example.com/visitor?id={distinctId}`

## How tested

On `dev` at `2412a08`, with PostgreSQL:

| Check | Result |
|---|---|
| `pnpm lint` | passed |
| `pnpm lint:i18n` | passed |
| `pnpm exec tsc --noEmit` | passed |
| `pnpm build` | passed |
| `pnpm test` | 288 files, 2313 tests, all passed |

The new tests cover the template (encoding, missing values, unknown placeholders, other protocols, a host from a placeholder) and the profile (with the setting, without it, without a distinct ID, on a share page).

By hand, in a production build with a visitor whose distinct ID is `visitor 7&a=b`:

- The button opens `https://crm.example.com/visitor?id=visitor%207%26a%3Db&session=<session ID>`, at 1280 and at 390 pixels wide.
- A visitor without a distinct ID has no button.
- The same visitor on a share page has no button.

## Screenshot

`screenshot.png` shows a session's profile with the setting on: the avatar, the session ID, browser and system, and below them the outlined **Open in CRM** button with the external link icon. All data in it is made up.
