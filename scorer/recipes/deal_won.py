"""Will this open deal be won?

Every deal is judged as it stood on the day it was made: what its contact did in the 30 days before.
So a deal that closed long ago and one that opened today are measured alike, and nothing from the course
of a deal can tell its end. The amount is left out, because Twenty keeps only its last value, which many
teams fill in when they win.
"""

import pandas as pd

from scorer.features import activity, days, plural, span, times, tokens

NAME = "deal_won"
QUESTION = "Will this open deal be won?"
RIGHT = "were won"
WHO = "deals"
LEAST = {"rows": 100, "positive": 50, "negative": 50}
BEFORE = pd.Timedelta(days=30)

NUMBERS = {
    "events": "Page views and events of the contact in the 30 days before the deal",
    "actions": "Named events in the 30 days before",
    "different_actions": "Different named events in the 30 days before",
    "different_pages": "Different pages in the 30 days before",
    "visits": "Visits in the 30 days before",
    "active_minutes": "Minutes between the first and last event of each visit, added up",
    "active_days": "Days with a visit in the 30 days before",
    "days_since_last": "Days from the last visit to the deal, 31 when there was none in the 30 days before",
    "contact_age_days": "Days from the contact to the deal",
}
CATEGORIES = {
    "email_kind": "Kind of the e-mail address",
    "source": "Where the contact's first known visit came from",
}
BASELINE = "events"
BASELINE_NAME = "most page views and events in the 30 days before the deal"


def examples(tables, as_of):
    """One row per deal whose contact is a person in the people table."""
    people = tables["people"].assign(created_at=lambda d: times(d.created_at)).set_index("person_id")
    touches = tables["touches"].assign(at=lambda d: times(d["at"])).sort_values(["at", "event_id"])
    by_person = dict(list(touches.groupby("person_id")))
    deals = tables["deals"].assign(created_at=lambda d: times(d.created_at), closed_at=lambda d: times(d.closed_at))
    rows = []
    for deal in deals.sort_values(["created_at", "deal_id"]).itertuples():
        if deal.person_id not in people.index or deal.created_at > as_of:
            continue
        person, start = people.loc[deal.person_id], deal.created_at
        seen = by_person.get(deal.person_id, touches.iloc[0:0])
        seen = seen[seen["at"] < start]
        near = seen[seen["at"] >= start - BEFORE]
        open_deal = pd.isna(deal.won)
        rows.append({
            "example_id": deal.deal_id, "person_id": deal.person_id, "starts_at": start, "asked_at": start,
            "known_at": pd.NaT if open_deal else deal.closed_at,
            "outcome": None if open_deal or pd.isna(deal.closed_at) else int(deal.won),
            "to_score": int(open_deal),
            **activity(near),
            "active_days": near["at"].dt.date.nunique(),
            "days_since_last": (start - near["at"].iloc[-1]).total_seconds() / 86400 if len(near) else 31.0,
            "contact_age_days": max(0.0, (start - person.created_at).total_seconds() / 86400),
            "email_kind": person.email_kind,
            "source": seen.source.iloc[0] if len(seen) else "none",
            "tokens": tokens(near),
        })
    return rows


IN_30 = f"in the {days(BEFORE)} before the deal"
SAY = {
    "events": lambda v: f"{plural(v, 'page view or event', 'page views and events')} {IN_30}",
    "actions": lambda v: f"{plural(v, 'action', 'actions')} {IN_30}",
    "different_actions": lambda v: f"{plural(v, 'kind of action', 'different kinds of action')} {IN_30}",
    "different_pages": lambda v: f"Opened {plural(v, 'page', 'different pages')} {IN_30}",
    "visits": lambda v: f"{plural(v, 'visit', 'visits')} {IN_30}",
    "active_minutes": lambda v: f"Active for {span(v, 'minute')} {IN_30}",
    "active_days": lambda v: f"Seen on {plural(v, 'day', 'days')} {IN_30}",
    "days_since_last": lambda v: f"Not seen {IN_30}" if v > 30 else f"Last seen {span(v, 'day')} before the deal",
    "contact_age_days": lambda v: f"Known for {span(v, 'day')} when the deal was made",
    "email_kind": lambda v: {
        "work": "Uses a work address", "free": "Uses a free mail service", "study": "Uses an address of a school or university",
    }.get(v, "Has no e-mail address"),
    "source": lambda v: {
        "direct": "First came directly", "internal": "First came from one of your own sites", "none": "Never seen before the deal",
    }.get(v, f"First came from {v}"),
}


def say_token(kind, name):
    return f"Did \"{name}\" {IN_30}" if kind == "event" else f"Opened {name} {IN_30}"


def too_few(counts):
    return (
        f"Needs {LEAST['positive']} won and {LEAST['negative']} lost deals that are linked to people; "
        f"there are {counts['positive']} and {counts['negative']}."
    )
