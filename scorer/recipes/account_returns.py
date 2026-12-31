"""Will this new account come back between day 2 and day 15?

A new account is a contact made within 3 days of the first visit with its ID. Older contacts are no new accounts.
Day one is the 24 hours from that first visit. A return is any visit with the ID after them, within 15 days.
The features hold what was known when day one ended and nothing later.
"""

import pandas as pd

from scorer.features import activity, days, plural, span, times, tokens

NAME = "account_returns"
QUESTION = "Will this new account come back between day 2 and day 15?"
RIGHT = "came back"
WHO = "accounts"
LEAST = {"rows": 300, "positive": 50, "negative": 0}
NEW_WITHIN_DAYS = 3
DAY_ONE = pd.Timedelta(hours=24)
WINDOW = pd.Timedelta(days=15)

NUMBERS = {
    "events": "Page views and events on day one",
    "actions": "Named events on day one",
    "different_actions": "Different named events on day one",
    "different_pages": "Different pages on day one",
    "visits": "Visits on day one",
    "active_minutes": "Minutes between the first and last event of each visit on day one, added up",
    "hours_to_last": "Hours from the first to the last event of day one",
    "visits_before": "Visits to the other sites before the first visit with the ID",
}
CATEGORIES = {
    "email_kind": "Kind of the e-mail address, unknown when the contact was made after day one",
    "source": "Where the first visit came from",
}
BASELINE = "events"
BASELINE_NAME = "most page views and events on day one"


def examples(tables, as_of):
    """One row per new account whose day one is over."""
    people, links, touches = (tables[t] for t in ("people", "links", "touches"))
    own = set(links.session_id[links.how == "id"])
    created = dict(zip(people.person_id, times(people.created_at)))
    kind = dict(zip(people.person_id, people.email_kind))
    rows = []
    for person, seen in touches.assign(at=times(touches["at"])).sort_values(["at", "event_id"]).groupby("person_id"):
        with_id = seen[seen.session_id.isin(own)]
        if person not in created or with_id.empty:
            continue
        start = with_id["at"].iloc[0]
        end = start + DAY_ONE
        if abs(created[person] - start) > pd.Timedelta(days=NEW_WITHIN_DAYS) or end > as_of:
            continue
        known_at = start + WINDOW
        later = with_id[(with_id["at"] >= end) & (with_id["at"] < known_at)]
        day_one = with_id[with_id["at"] < end]
        before = seen[~seen.session_id.isin(own) & (seen["at"] < start)]
        rows.append({
            "example_id": person, "person_id": person, "starts_at": start, "asked_at": end, "known_at": known_at,
            "outcome": int(len(later) > 0) if known_at <= as_of else None,
            "to_score": int(known_at > as_of),
            **activity(day_one),
            "hours_to_last": (day_one["at"].iloc[-1] - start).total_seconds() / 3600,
            "visits_before": before.visit_id.nunique(),
            "email_kind": kind[person] if created[person] <= end else "unknown",
            "source": day_one.source.iloc[0],
            "tokens": tokens(day_one),
        })
    return rows


SAY = {
    "events": lambda v: f"{plural(v, 'page view or event', 'page views and events')} on day one",
    "actions": lambda v: f"{plural(v, 'action', 'actions')} on day one",
    "different_actions": lambda v: f"{plural(v, 'kind of action', 'different kinds of action')} on day one",
    "different_pages": lambda v: f"Opened {plural(v, 'page', 'different pages')} on day one",
    "visits": lambda v: f"{plural(v, 'visit', 'visits')} on day one",
    "active_minutes": lambda v: f"Active for {span(v, 'minute')} on day one",
    "hours_to_last": lambda v: f"Last seen {span(v, 'hour')} after the first visit of day one",
    "visits_before": lambda v: f"{plural(v, 'visit', 'visits')} to your other sites before signing up",
    "email_kind": lambda v: {
        "work": "Uses a work address", "free": "Uses a free mail service", "study": "Uses an address of a school or university",
        "none": "Has no e-mail address",
    }.get(v, "The contact was made after day one"),
    "source": lambda v: {"direct": "Came directly", "internal": "Came from one of your own sites"}.get(v, f"Came from {v}"),
}


def say_token(kind, name):
    return f"Did \"{name}\" on day one" if kind == "event" else f"Opened {name} on day one"


def too_few(counts):
    return (
        f"Needs {LEAST['rows']} new accounts with {days(WINDOW)} behind them and {LEAST['positive']} that came back; "
        f"there are {counts['rows']} and {counts['positive']}."
    )
