"""From what was read to the five tables of the contract. Nothing here reads or writes anything."""

import re

import pandas as pd

from sync.twenty_transform import text

ENCODED_ADDRESS = re.compile(r"[^/?&=\s]*%40[^/?&=\s]*", re.I)


def blank(value):
    return value is None or bool(pd.isna(value)) or not str(value).strip()


def domain(value):
    value = str(value).strip().lower().rstrip(".")
    return value[4:] if value.startswith("www.") else value


def traffic_source(utm_source, referrer_domain, own_sites):
    """utm_source when set, else the referrer without www., `internal` for an own site, else `direct`."""
    if not blank(utm_source):
        named = text(utm_source)
        return named.lower()[:100] if named else "direct"
    if blank(referrer_domain):
        return "direct"
    referrer = domain(referrer_domain)
    return "internal" if referrer in {domain(s) for s in own_sites} else referrer


def clean_path(value):
    """A path without its query and without an address that somebody put into it."""
    if blank(value):
        return None
    return text(ENCODED_ADDRESS.sub("", re.split(r"[?#]", str(value), maxsplit=1)[0]))


def sources(rows, own_sites):
    pairs = {}
    found = []
    for pair in zip(rows.utm_source, rows.referrer_domain):
        key = tuple("" if blank(v) else v for v in pair)
        if key not in pairs:
            pairs[key] = traffic_source(*key, own_sites)
        found.append(pairs[key])
    return pd.Series(found, index=rows.index, dtype="object")


def match(people, visitors, bridges):
    """Which visitor is which person: by the match ID itself, then over the bridge to another site.

    A bridge ID that leads to two people says nothing about either and is left out.
    When two people hold one match ID, the one made first gets the visitor.
    """
    known = people[people.match_id.notna()].sort_values(["created_at", "person_id"]).drop_duplicates("match_id")
    person_of = dict(zip(known.match_id, known.person_id))
    by_id = visitors.assign(person_id=visitors.distinct_id.map(person_of), how="id")
    by_id = by_id[by_id.person_id.notna()]

    by_bridge = visitors.iloc[0:0].assign(person_id=None, how="bridge")
    if bridges is not None and len(bridges) and len(by_id):
        person_by_session = dict(zip(by_id.session_id, by_id.person_id))
        ends = bridges.assign(person_id=bridges.session_id.map(person_by_session))
        ends = ends[ends.person_id.notna()][["bridge_id", "person_id", "site"]].rename(columns={"site": "from_site"})
        ends = ends[ends.groupby("bridge_id").person_id.transform("nunique") == 1].drop_duplicates()
        far = visitors[~visitors.session_id.isin(by_id.session_id)].merge(ends, left_on="distinct_id", right_on="bridge_id")
        far = far[far.site != far.from_site].drop_duplicates("session_id")
        by_bridge = far.assign(how="bridge")
    parts = [p[[*visitors.columns, "person_id", "how"]] for p in (by_id, by_bridge) if len(p)]
    return pd.concat(parts, ignore_index=True) if parts else by_id.reset_index(drop=True)


def links_table(matched, public_url):
    out = matched[["session_id", "person_id", "site", "how", "first_seen", "last_seen"]].copy()
    out["umami_url"] = [
        f"{public_url.rstrip('/')}/websites/{w}/sessions/{s}" for w, s in zip(matched.website_id, matched.session_id)
    ]
    return out


def touches_table(events, matched, own_sites):
    """Every page view and event of a known person. Its source is that of the visit it belongs to,
    which the visit's first event tells: a later click inside the site says nothing of where they came from."""
    rows = events.merge(matched[["session_id", "person_id"]], on="session_id").sort_values(["at", "event_id"])
    first = rows.drop_duplicates("visit_id")
    source_of = dict(zip(first.visit_id, sources(first, own_sites)))
    named = rows.event_name.map(lambda v: not blank(v)).astype(bool)
    path = rows.url_path.map(clean_path)
    title = rows.page_title.map(text)
    return pd.DataFrame({
        "event_id": rows.event_id, "session_id": rows.session_id, "visit_id": rows.visit_id, "person_id": rows.person_id,
        "at": rows["at"], "site": rows.site, "kind": named.map({True: "event", False: "page"}),
        "name": rows.event_name.map(text).where(named, title.where(title.notna(), path)),
        "path": path, "source": rows.visit_id.map(source_of),
    }).drop_duplicates("event_id").reset_index(drop=True)


def traffic_table(traffic, events, matched, own_sites):
    """All visitors by the day they were first seen, and how many of them are known."""
    keys = ["day", "site", "source"]
    total = traffic.assign(source=sources(traffic, own_sites)).groupby(keys, as_index=False).visitors.sum()
    first = events.sort_values(["at", "event_id"]).drop_duplicates("session_id")
    source_of = dict(zip(first.session_id, sources(first, own_sites)))
    known = matched.assign(
        day=pd.to_datetime(matched.created_at, utc=True).dt.strftime("%Y-%m-%d"),
        source=matched.session_id.map(source_of).fillna("direct"),
    ).groupby(keys, as_index=False).agg(known=("session_id", "nunique"))
    out = total.merge(known, on=keys, how="left")
    out["known"] = out.known.fillna(0).astype("int64")
    return out


def people_table(raw, matched, public_url, now):
    """The country is Twenty's, else the one of the person's newest visit."""
    out = raw[raw.match_id.notna()].drop_duplicates("person_id").copy()
    seen = matched[matched.country.notna()].sort_values("last_seen").drop_duplicates("person_id", keep="last")
    country = out.country.astype("object")
    out["country"] = country.where(country.notna(), out.person_id.map(dict(zip(seen.person_id, seen.country))))
    out["twenty_url"] = [f"{public_url.rstrip('/')}/object/person/{p}" for p in out.person_id]
    out["synced_at"] = now
    return out.reset_index(drop=True)


def deals_table(raw, won_stages, lost_stages):
    """`won` comes from the settings' stages alone. An open deal has no closing time: Twenty's close date is a plan there."""
    out = raw.drop_duplicates("deal_id").copy()
    won = out.stage.map(lambda s: True if s in won_stages else False if s in lost_stages else None).astype("object")
    closed = out.close_date.where(out.close_date.notna(), out.updated_at)
    out["won"] = won.astype("boolean")
    out["closed_at"] = closed.where(out.won.notna())
    return out.reset_index(drop=True)
