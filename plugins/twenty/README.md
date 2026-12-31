# hops-dashi for Twenty

Shows on each person how likely they are to come back or to buy, why, and when they were last on your sites. The scores come from your own [hops-dashi](https://github.com/MagicLex/hops-dashi), which joins Umami and Twenty.

## What it adds

- **Fields on Person**: Score, Score state, Score reason, Last seen on site, a link to hops-dashi, and Score details, which holds all reasons for the panel. You can filter, sort and build views on them. They are read-only in Twenty, and their changes stay out of the audit log.
- **A panel on a person's page**: the score with its state, up to three reasons, the last visit, and a button that opens the person in hops-dashi.
- **A timer**: once an hour it reads what is new and writes only what changed.

A score has one of three states:

| State | Meaning |
|---|---|
| Live | It has proved itself on past cases. |
| On trial | It is still being tested. The panel says so. |
| Too few cases | There is no score, and none is shown. |

How often a score was right stands in hops-dashi.

## Set it up

1. In hops-dashi, set the plug-in token. Without it, hops-dashi gives no scores.
2. In Twenty, open the settings of this app and enter the address of hops-dashi, such as `https://dashi.example.com`, and the token.
3. The app's health check says whether both are right. The first scores come within two hours.

It needs Twenty 2.77 or newer, and Twenty's server must be able to reach hops-dashi.

## What data goes where

| From | To | What |
|---|---|---|
| Twenty | hops-dashi | The token, and the time from which scores are wanted. Nothing about your people. |
| hops-dashi | Twenty | For each person: Twenty's own ID, what is predicted, score, state, up to three reasons, last visit, time of scoring, and a path. |
| hops-dashi | the person's page | The button is a plain link. hops-dashi opens in a new tab, with its own login. |

Nothing goes to anybody else. Twenty keeps the token as a secret, and only the timer and the health check use it, on the server. The panel reads Twenty's fields and never calls hops-dashi. Whoever may see a person in Twenty can see the score too, unless you hide the fields in a role.

## What it may do

It may read and update people, and nothing else: no other object, no creating, no deleting, no settings.

Twenty takes many changed people in one call only through `createPeople` with `upsert`, which updates a person that exists. The app first reads which people exist and leaves out the others, and it has no right to create one.

## Good to know

- hops-dashi can hold two predictions for one person, and Twenty shows one: live before on trial before too few cases, then the newest.
- When a page or a batch fails, everything else is still written. The run is marked as failed, and the next one fetches what is missing.
- A score that hops-dashi no longer gives stays in Twenty as it was.
- Removing the app removes its fields and their values.

Licence: MIT. Setting up a development copy: [SETUP.md](SETUP.md).
