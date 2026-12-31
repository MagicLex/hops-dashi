"""What the sync asks of Umami's database. Each query runs there and brings only the rows that are needed.

They read four tables: website, session, website_event, session_data.
Of session_data they read the visitor's ID and the one property that the settings name as the bridge.
The other properties can hold names and addresses and are never asked for.
"""

import re

DOMAIN = re.compile(r"[A-Za-z0-9.:_-]+")
PROPERTY = re.compile(r"[A-Za-z0-9 ._:-]+")


def quoted(value, allowed):
    if not allowed.fullmatch(value or ""):
        raise ValueError(f"the settings hold a value that cannot stand in a query: {value!r}")
    return f"'{value}'"


def sites_sql(sites):
    if not sites:
        raise ValueError("umami.sites is empty: name at least one site")
    return ", ".join(quoted(s, DOMAIN) for s in sites)


def visitors_with_id(sites):
    """Sessions with an ID. It stands in the session, else in its data, where the newest counts."""
    return f"""
      SELECT s.session_id, s.website_id, w.domain, s.country, s.created_at, COALESCE(s.distinct_id, d.distinct_id) AS distinct_id
      FROM public.session s
      JOIN public.website w ON w.website_id = s.website_id AND w.domain IN ({sites_sql(sites)})
      LEFT JOIN (
        SELECT DISTINCT ON (session_id) session_id, distinct_id FROM public.session_data
        WHERE distinct_id IS NOT NULL ORDER BY session_id, created_at DESC
      ) d ON d.session_id = s.session_id
      WHERE COALESCE(s.distinct_id, d.distinct_id) IS NOT NULL"""


def visitors(sites):
    return f"""
    SELECT CAST(v.session_id AS text) AS session_id, CAST(v.website_id AS text) AS website_id, v.domain AS site,
      v.distinct_id, v.country, v.created_at, COALESCE(MIN(e.created_at), v.created_at) AS first_seen,
      COALESCE(MAX(e.created_at), v.created_at) AS last_seen
    FROM ({visitors_with_id(sites)}) v
    LEFT JOIN public.website_event e ON e.session_id = v.session_id
    GROUP BY v.session_id, v.website_id, v.domain, v.distinct_id, v.country, v.created_at"""


def bridges(sites, bridge_property):
    return f"""
    SELECT DISTINCT CAST(d.session_id AS text) AS session_id, w.domain AS site, d.string_value AS bridge_id
    FROM public.session_data d
    JOIN public.website w ON w.website_id = d.website_id AND w.domain IN ({sites_sql(sites)})
    WHERE d.data_key = {quoted(bridge_property, PROPERTY)} AND d.string_value <> ''"""


def events(sites):
    """Page views (type 1) and named events (type 2) of the visitors with an ID."""
    return f"""
    SELECT CAST(e.event_id AS text) AS event_id, CAST(e.session_id AS text) AS session_id,
      CAST(e.visit_id AS text) AS visit_id, e.created_at AS at, v.domain AS site, e.event_name, e.page_title, e.url_path,
      e.utm_source, e.referrer_domain
    FROM public.website_event e
    JOIN ({visitors_with_id(sites)}) v ON v.session_id = e.session_id
    WHERE e.event_type IN (1, 2)"""


def traffic(sites):
    """All visitors by the day they were first seen and by what their first event says of where they came from."""
    return f"""
    SELECT to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, w.domain AS site,
      COALESCE(f.utm_source, '') AS utm_source, COALESCE(f.referrer_domain, '') AS referrer_domain,
      COUNT(*) AS visitors
    FROM public.session s
    JOIN public.website w ON w.website_id = s.website_id AND w.domain IN ({sites_sql(sites)})
    LEFT JOIN (
      SELECT DISTINCT ON (session_id) session_id, utm_source, referrer_domain
      FROM public.website_event ORDER BY session_id, created_at, event_id
    ) f ON f.session_id = s.session_id
    GROUP BY 1, 2, 3, 4"""


def mounts(settings):
    umami = settings["umami"]
    sites = umami["sites"]
    found = {
        "visitors": (visitors(sites), ["session_id"], "Umami visitors with an ID on the chosen sites"),
        "touches": (events(sites), ["event_id"], "Page views and events of the Umami visitors with an ID"),
        "traffic": (traffic(sites), ["day", "site", "utm_source", "referrer_domain"], "Umami visitors by first day and origin"),
    }
    if umami.get("bridge_property"):
        found["bridges"] = (
            bridges(sites, umami["bridge_property"]), ["session_id", "bridge_id"],
            "The ID that a visitor has on another site, from the bridge property",
        )
    return {f"{settings['prefix']}_umami_{what}": (" ".join(q.split()), keys, text) for what, (q, keys, text) in found.items()}
