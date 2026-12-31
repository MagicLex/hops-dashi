"""The sync on made-up rows. No network and no login."""

import json

import pandas as pd
import pytest

from sync import build, store, twenty, umami
from sync.twenty_transform import email_kind, reduce_rows

SITES = ["www.example.com", "app.example.com"]


def at(text):
    return pd.Timestamp(text, tz="UTC")


def people(*rows):
    return pd.DataFrame(
        [{"person_id": p, "match_id": m, "created_at": at(c), "country": None} for p, m, c in rows]
    )


def visitors(*rows):
    return pd.DataFrame([
        {"session_id": s, "website_id": "w-" + site, "site": site, "distinct_id": d, "country": "SE",
         "created_at": at("2030-01-02"), "first_seen": at("2030-01-02"), "last_seen": at("2030-01-03")}
        for s, site, d in rows
    ])


def event(i, session, visit, when, name=None, path="/", utm=None, referrer=None, site="app.example.com"):
    return {"event_id": i, "session_id": session, "visit_id": visit, "at": at(when), "site": site, "event_name": name,
            "page_title": "A page", "url_path": path, "utm_source": utm, "referrer_domain": referrer}


PEOPLE = people(("p1", "m1", "2030-01-01"), ("p2", "m2", "2030-01-01"), ("p3", None, "2030-01-01"))
VISITORS = visitors(
    ("s1", "app.example.com", "m1"), ("s2", "app.example.com", "m2"), ("s3", "app.example.com", "nobody"),
    ("s4", "www.example.com", "anon-1"), ("s5", "app.example.com", "anon-1"), ("s6", "www.example.com", "anon-both"),
)
BRIDGES = pd.DataFrame(
    [("s1", "app.example.com", "anon-1"), ("s1", "app.example.com", "anon-both"), ("s2", "app.example.com", "anon-both"),
     ("s3", "app.example.com", "anon-1")],
    columns=["session_id", "site", "bridge_id"],
)


def test_the_match_id_links_a_visitor():
    got = build.match(PEOPLE, VISITORS, None)
    assert dict(zip(got.session_id, got.person_id)) == {"s1": "p1", "s2": "p2"}
    assert set(got.how) == {"id"}


def test_two_people_with_one_match_id_give_the_visitor_to_the_first():
    twice = people(("later", "m1", "2030-02-01"), ("first", "m1", "2030-01-01"))
    assert list(build.match(twice, VISITORS, None).person_id) == ["first"]


def test_nobody_matches():
    got = build.match(people(("p9", "m9", "2030-01-01")), VISITORS, BRIDGES)
    assert len(got) == 0
    assert len(build.links_table(got, "https://umami.example.com")) == 0


def test_the_bridge_links_the_session_on_another_site_only():
    got = build.match(PEOPLE, VISITORS, BRIDGES).set_index("session_id")
    assert got.loc["s4", "person_id"] == "p1" and got.loc["s4", "how"] == "bridge"
    assert "s5" not in got.index  # the same ID on the site that the bridge starts from


def test_a_bridge_to_two_people_links_neither():
    assert "s6" not in set(build.match(PEOPLE, VISITORS, BRIDGES).session_id)


@pytest.mark.parametrize("address, kind", [
    ("a@firm.example", "work"), ("a@GMAIL.com", "free"), ("a@yahoo.co.uk", "free"), ("a@web.de", "free"),
    ("a@cs.college.edu", "study"), ("a@town.ac.uk", "study"), ("a@student.town.example", "study"),
    ("a@uni-town.example", "study"), ("a@unity.example", "work"), ("", "none"), (None, "none"), ("no address", "none"),
])
def test_kinds_of_email(address, kind):
    assert email_kind(address) == kind


@pytest.mark.parametrize("nest", [lambda v: v, json.dumps])
def test_no_address_leaves_the_transform(nest):
    raw = pd.DataFrame([{
        "id": "p1", "accountId": "m1", "name": nest({"firstName": "ann@firm.example", "lastName": "Ex"}),
        "emails": nest({"primaryEmail": "ann@firm.example", "additionalEmails": ["ann@gmail.com"]}),
        "jobTitle": "Cook, ann@firm.example", "createdBy": nest({"source": "API"}),
        "company": nest({"name": "Firm", "employees": 12, "address": {"addressCountry": "se"}}),
        "createdAt": "2030-01-01T10:00:00.000Z",
    }])
    out = reduce_rows(raw, {"kind": "people", "match_field": "accountId"})
    assert "@" not in out.to_csv()
    row = out.iloc[0]
    assert (row.match_id, row["name"], row.email_kind, row.source, row.company_employees, row.country) == (
        "m1", "Ex", "work", "api", 12, "SE")


def test_a_match_field_of_addresses_is_refused():
    raw = pd.DataFrame([{"id": "p1", "login": "ann@firm.example"}])
    with pytest.raises(ValueError, match="never copies"):
        reduce_rows(raw, {"kind": "people", "match_field": "login"})


@pytest.mark.parametrize("utm, referrer, source", [
    ("News_Letter", "www.search.example", "news_letter"), (None, "www.Search.example", "search.example"),
    ("", "", "direct"), (None, None, "direct"), (None, "example.com", "internal"), (None, "www.example.com", "internal"),
    (None, "app.example.com", "internal"), (None, "other.example.com", "other.example.com"),
])
def test_traffic_sources(utm, referrer, source):
    assert build.traffic_source(utm, referrer, SITES) == source


def test_touches_take_the_source_of_their_visit_and_lose_query_and_address():
    events = pd.DataFrame([
        event("e2", "s1", "v1", "2030-01-02 10:05", name="signup", path="/join?token=1", referrer="app.example.com"),
        event("e1", "s1", "v1", "2030-01-02 10:00", path="/u/ann%40firm.example/home#x", referrer="search.example"),
        event("e3", "s3", "v2", "2030-01-02 10:00"),
    ])
    got = build.touches_table(events, build.match(PEOPLE, VISITORS, None), SITES).set_index("event_id")
    assert set(got.index) == {"e1", "e2"}  # s3 is nobody that Twenty knows
    assert set(got.source) == {"search.example"}
    assert list(got.loc["e2", ["kind", "name", "path"]]) == ["event", "signup", "/join"]
    assert list(got.loc["e1", ["kind", "name", "path"]]) == ["page", "A page", "/u//home"]


def test_traffic_counts_all_visitors_and_the_known_ones():
    traffic = pd.DataFrame(
        [("2030-01-02", "app.example.com", "", "search.example", 5), ("2030-01-02", "app.example.com", "", "www.search.example", 2)],
        columns=["day", "site", "utm_source", "referrer_domain", "visitors"],
    )
    events = pd.DataFrame([event("e1", "s1", "v1", "2030-01-02 10:00", referrer="search.example")])
    got = build.traffic_table(traffic, events, build.match(PEOPLE, VISITORS.iloc[:1], None), SITES)
    assert got.to_dict("records") == [
        {"day": "2030-01-02", "site": "app.example.com", "source": "search.example", "visitors": 7, "known": 1}]


def test_deals_follow_the_stages_of_the_settings():
    raw = reduce_rows(pd.DataFrame([
        {"id": i, "stage": s, "pointOfContactId": "p1", "amount": {"amountMicros": 2500000, "currencyCode": "EUR"},
         "createdAt": "2030-01-01T00:00:00Z", "closeDate": "2030-02-01T00:00:00Z", "updatedAt": "2030-01-20T00:00:00Z"}
        for i, s in (("d1", "SIGNED"), ("d2", "GONE"), ("d3", "NEW"))
    ]), {"kind": "deals"})
    got = store.typed(build.deals_table(raw, ["SIGNED"], ["GONE"]), store.TABLES["deals"][2]).set_index("deal_id")
    assert bool(got.won["d1"]) is True and bool(got.won["d2"]) is False and pd.isna(got.won["d3"])
    assert pd.isna(got.closed_at["d3"]) and got.amount["d1"] == 2.5


def test_no_deals_is_normal():
    raw = reduce_rows(pd.DataFrame(), {"kind": "deals"})
    assert len(store.typed(build.deals_table(raw, ["WON"], ["LOST"]), store.TABLES["deals"][2])) == 0


def test_paging_goes_on_only_after_a_full_page():
    assert twenty.more_to_come(0, 60) and twenty.more_to_come(60, 119)
    assert not twenty.more_to_come(60, 118) and not twenty.more_to_come(0, 0)
    asked = {q["name"]: q["value"] for q in twenty.page_endpoint("people", "accountId", "abc")["queryParams"]}
    assert asked["filter"] == 'accountId[is]:NOT_NULL,id[gte]:"abc"' and asked["limit"] == "60"


def test_the_queries_name_no_visitor_property_but_the_bridge():
    settings = {"prefix": "x", "umami": {"sites": SITES, "bridge_property": "web id"}}
    queries = {n: q for n, (q, _, _) in umami.mounts(settings).items()}
    assert [n for n, q in queries.items() if "string_value" in q] == ["x_umami_bridges"]
    assert "d.data_key = 'web id'" in queries["x_umami_bridges"]
    settings["umami"]["bridge_property"] = None
    assert "x_umami_bridges" not in umami.mounts(settings)
    with pytest.raises(ValueError):
        umami.sites_sql(["a'; DROP TABLE session"])
