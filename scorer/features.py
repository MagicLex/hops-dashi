"""What the recipes count from a person's touches, and how a value is said."""

import re

import pandas as pd

# The first token of every row, so that a small team without a frequent event still has a vocabulary.
ALWAYS = "always"
SEPARATOR = "|"


def times(values):
    return pd.to_datetime(values, utc=True).astype("datetime64[us, UTC]")


def activity(seen):
    """How much somebody did in the touches given."""
    events = seen[seen.kind == "event"]
    spans = seen.groupby("visit_id")["at"].agg(["min", "max"])
    return {
        "events": len(seen), "actions": len(events), "different_actions": events.name.nunique(),
        "different_pages": seen.path[seen.kind == "page"].nunique(), "visits": len(spans),
        "active_minutes": float((spans["max"] - spans["min"]).dt.total_seconds().sum() / 60) if len(spans) else 0.0,
    }


def page_group(path):
    """The first parts of a path. A part with a digit is taken for an ID, which would name one page of one person."""
    parts = [p for p in str(path or "").split("/") if p][:3]
    return "/" + "/".join("…" if re.search(r"\d", p) else p for p in parts)


def tokens(seen):
    """What was done and opened, once each. The model keeps those that enough people of its training part share."""
    found = {f"event:{n}" for n in seen.name[seen.kind == "event"].dropna()}
    found |= {f"page:{page_group(p)}" for p in seen.path[seen.kind == "page"].dropna()}
    return SEPARATOR.join([ALWAYS, *sorted(t.replace(SEPARATOR, " ")[:120] for t in found)])


def plural(value, one, many):
    value = round(float(value))
    return f"{value} {one if value == 1 else many}" if value else f"no {one}"


def span(value, unit):
    """A length of time, such as 3 hours or less than a day."""
    value = round(float(value))
    if value < 1:
        return f"less than {'an' if unit == 'hour' else 'a'} {unit}"
    return f"{value} {unit}" if value == 1 else f"{value} {unit}s"


def days(delta):
    return f"{int(delta.total_seconds() // 86400)} days"
