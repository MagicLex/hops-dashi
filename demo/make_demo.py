"""Makes the example data of hops-dashi: an invented firm, Northlog, that sells a log tool.

Every person, company and figure is made up. The tables have the columns of docs/contract.md,
so that a team's own tables take their place by a change of the prefix alone.

    python demo/make_demo.py                 # writes dashi_demo_* to Hopsworks
    python demo/make_demo.py --dry-run       # makes the rows and checks them, writes nothing
"""

import argparse
import datetime as dt
import math
import uuid

import numpy as np
import pandas as pd

PEOPLE, DEALS, HISTORY, TRAFFIC_DAYS = 1200, 240, 300, 180
WWW, APP = "www.northlog.example", "app.northlog.example"
UTC = dt.timezone.utc

FIRST = {
    "SE": "Elin Oskar Maja Nils Saga Axel Freja Hugo Tove Viktor Alva Anton",
    "DE": "Lena Jonas Clara Felix Mareike Tobias Anke Moritz Greta Stefan Ines Lukas",
    "FR": "Camille Hugo Manon Julien Chloe Antoine Lucie Mathis Elodie Bastien",
    "GB": "Amelia Harry Imogen Callum Freya Rhys Niamh Ewan Beth Alistair",
    "US": "Jordan Taylor Morgan Avery Casey Logan Riley Dana Brooke Emmett",
    "IN": "Ananya Rohan Priya Arjun Kavya Vikram Meera Nikhil Isha Sanjay",
    "NL": "Sanne Bram Femke Daan Lotte Sem Roos Thijs Marit Joost",
    "ES": "Lucia Pablo Carmen Diego Marta Alvaro Nuria Javier Irene Sergio",
    "PL": "Zofia Kacper Hanna Piotr Ola Marek Iga Tomasz Ewa Bartek",
    "BR": "Beatriz Thiago Larissa Caio Renata Rafael Livia Bruno Camila Otavio",
}
LAST = {
    "SE": "Lindqvist Ekdahl Sandell Norling Bergvall Hedman Ostberg Wiklund",
    "DE": "Brandner Kesselring Vossberg Hartlieb Rademann Steinhoff Lohmeyer Ziegenfuss",
    "FR": "Delacourt Marchandise Perrineau Vauclair Boissard Lemarchal Fontanel",
    "GB": "Hathersage Wainscott Pemberley Tredwell Ashcombe Garraway Llewell",
    "US": "Hollister Brandywine Castellane Whitlow Marbury Kettering Delano",
    "IN": "Raghunath Deshmane Iyengar Bhattal Kulkarne Subramani Chaturve",
    "NL": "Vermeij Hoogland Terpstra Kuipers Brouwerij Dijkgraaf Zandstra",
    "ES": "Villarejo Montalban Echevar Cabrales Figueral Santolaya Otero",
    "PL": "Wisnicki Zawadka Kowalewicz Borucki Malinowska Grabiec Sadowy",
    "BR": "Figueiral Nogueira Vasconcel Teixeira Azevedo Moreira Pacheco",
}
COUNTRY = {"SE": 14, "DE": 19, "FR": 9, "GB": 13, "US": 17, "IN": 10, "NL": 7, "ES": 4, "PL": 4, "BR": 3}
COMPANY_A = "Alder Brisk Cobalt Dovetail Ember Fjord Garnet Harbor Inlet Juniper Kestrel Lumen Marlow Nimbus Orchard Pebble Quarry Rowan Saltmarsh Tidewater Umber Vireo Willow Yarrow Zephyr".split()
COMPANY_B = "Freight Pay Mobility Robotics Health Grid Retail Foods Insurance Games Media Travel Labs Energy Learning Logistics".split()
TITLES = ["Platform engineer", "Site reliability engineer", "Head of platform", "Backend developer", "DevOps lead", "CTO", "Engineering manager", "Data engineer", "Security engineer", "IT operations manager"]
WWW_SOURCES = {  # share of visitors, how much more or less likely they are to become a contact
    "google.com": (0.37, 1.0), "direct": (0.24, 1.1), "linkedin": (0.12, 0.7), "github.com": (0.08, 2.3),
    "news.ycombinator.com": (0.05, 0.3), "newsletter": (0.06, 1.7), "chatgpt.com": (0.05, 1.4), "duckduckgo.com": (0.03, 0.9),
}
WWW_PAGES = [
    ("/", "Northlog: logs you can read"), ("/pricing", "Pricing"), ("/features/alerts", "Alerts"), ("/features/search", "Log search"),
    ("/customers", "Customers"), ("/blog/reading-a-stack-trace", "How to read a stack trace"), ("/blog/log-costs", "What your logs really cost"),
    ("/compare", "Northlog compared"), ("/security", "Security"), ("/demo", "Book a demo"),
]
APP_PAGES = [
    ("/home", "Home"), ("/search", "Search logs"), ("/sources", "Sources"), ("/alerts", "Alerts"), ("/dashboards", "Dashboards"), ("/settings/team", "Team"), ("/settings/billing", "Billing"),
]


def sigmoid(x):
    return 1 / (1 + math.exp(-x))


class Firm:
    def __init__(self, now, seed):
        self.now = now
        self.rng = np.random.default_rng(seed)
        self.outage = (now - dt.timedelta(days=43)).date()  # a day on which the app's tracking was silent
        self.sites = {WWW: self.id(), APP: self.id()}

    def id(self):
        return str(uuid.UUID(bytes=self.rng.bytes(16), version=4))

    def pick(self, items, weights=None):
        p = None if weights is None else np.asarray(weights, float) / np.sum(weights)
        return items[int(self.rng.choice(len(items), p=p))]

    def busy(self, day):
        """How busy a day is: weekends, high summer and the turn of the year are quiet."""
        level = 0.42 if day.weekday() >= 5 else 1.0
        if (day.month, day.day) >= (12, 23) or (day.month, day.day) <= (1, 2):
            level *= 0.5
        elif day.month in (7, 8):
            level *= 0.75
        return level

    def moment(self, day):
        hour = float(np.clip(self.rng.normal(13.2, 3.6), 0.2, 23.6))
        return dt.datetime.combine(day, dt.time(), UTC) + dt.timedelta(hours=hour)

    def people(self):
        rng, today = self.rng, self.now.date()
        days = [today - dt.timedelta(days=HISTORY - 1 - i) for i in range(HISTORY)]
        weights = [self.busy(d) * (0.65 + 0.7 * i / HISTORY) for i, d in enumerate(days)]
        companies = []
        for a in COMPANY_A:
            for b in COMPANY_B:
                companies.append((f"{a} {b}", int(np.clip(rng.lognormal(4.6, 1.5), 3, 42000)), self.pick(list(COUNTRY), list(COUNTRY.values()))))
        rng.shuffle(companies)
        companies = companies[:310]
        pull = 1 / np.arange(6, 6 + len(companies))
        rows = []
        for _ in range(PEOPLE):
            made = self.moment(self.pick(days, weights))
            if made > self.now - dt.timedelta(minutes=40):
                made = self.now - dt.timedelta(hours=float(rng.uniform(1, 9)))
            kind = self.pick(["work", "free", "study", "none"], [40, 52, 6, 2])
            company = employees = None
            country = self.pick(list(COUNTRY), list(COUNTRY.values()))
            if kind == "work" or rng.random() < 0.08:
                company, employees, home = self.pick([tuple(c) for c in companies], pull)
                employees = int(employees)
                country = home if rng.random() < 0.8 else country
            name = f"{self.pick(FIRST[country].split())} {self.pick(LAST[country].split())}"
            person = self.id()
            rows.append({
                "person_id": person, "match_id": person, "name": None if rng.random() < 0.03 else name,
                "job_title": self.pick(TITLES) if rng.random() < (0.72 if kind == "work" else 0.15) else None,
                "company_name": company, "company_employees": employees, "email_kind": kind,
                "country": country if rng.random() < 0.94 else None,
                "source": self.pick(["app sign-up", "demo form", "newsletter", "webinar", "import"], [74, 9, 8, 6, 3]),
                "created_at": made, "twenty_url": f"https://crm.northlog.example/object/person/{person}", "synced_at": self.now,
                "_interest": float(rng.normal(0.15 if kind == "work" else 0, 1)),
            })
        return rows

    def visit(self, session, start, count, pages, first=()):
        """One visit: pages and events some seconds or minutes apart, none after now."""
        at, visit = start, self.id()
        steps = list(first) + [("page", *self.pick(pages)) for _ in range(max(0, count - len(first)))]
        for kind, path, name in steps:
            if at > self.now or (session["site"] == APP and at.date() == self.outage):
                return
            session["touches"].append({
                "event_id": self.id(), "session_id": session["session_id"], "visit_id": visit, "person_id": session["person_id"],
                "at": at, "site": session["site"], "kind": kind, "name": name, "path": path, "source": session["source"],
            })
            at += dt.timedelta(seconds=float(np.clip(self.rng.exponential(75), 4, 900)))

    def session(self, person, site, how, source):
        return {"session_id": self.id(), "person_id": person["person_id"], "site": site, "how": how, "source": source, "touches": []}

    def behaviour(self, person):
        """The sessions of one person: perhaps the website first, then the app."""
        rng, z, made, out = self.rng, person["_interest"], person["created_at"], []
        if rng.random() < 0.27:
            names = list(WWW_SOURCES)
            source = self.pick(names, [WWW_SOURCES[n][0] * WWW_SOURCES[n][1] for n in names])
            web = self.session(person, WWW, "bridge", source)
            before = sorted((float(rng.exponential(5)) for _ in range(1 + rng.poisson(0.7))), reverse=True)
            for days in before:
                first = [("page", *WWW_PAGES[1])] if rng.random() < sigmoid(z - 0.4) else []
                self.visit(web, made - dt.timedelta(days=min(days, 24), minutes=12), 1 + rng.poisson(2.2), WWW_PAGES, first)
            out.append(web)
        if rng.random() < 0.07:  # a blocked script: the person is in the CRM and unknown to the analytics
            return out
        app = self.session(person, APP, "id", "internal" if out else self.pick(["direct", "google.com", "github.com"], [6, 3, 1]))
        did = {
            "source_connected": rng.random() < sigmoid(z - 0.5),
            "query_run": rng.random() < sigmoid(z + 0.1),
            "invite_sent": rng.random() < sigmoid(1.1 * z - 2.6),
            "billing_viewed": rng.random() < sigmoid(z - 2.1),
        }
        where = {"source_connected": "/sources", "query_run": "/search", "invite_sent": "/settings/team", "billing_viewed": "/settings/billing"}
        first = [("event", "/welcome", "signup_completed"), ("page", *APP_PAGES[0])] + [("event", where[k], k) for k, yes in did.items() if yes]
        self.visit(app, made + dt.timedelta(seconds=float(rng.uniform(5, 90))), len(first) + rng.poisson(1.6 * math.exp(0.35 * z)), APP_PAGES, first)
        back = sigmoid(-2.0 + 0.85 * z + 1.0 * did["source_connected"] + 1.1 * did["invite_sent"] + 0.4 * did["query_run"])
        person["_stays"] = bool(rng.random() < back)
        at = made + dt.timedelta(days=1.05 + float(rng.exponential(2.6))) if person["_stays"] else None
        if at is None and rng.random() < 0.03:
            at = made + dt.timedelta(days=float(rng.uniform(18, 70)))
        stop = float(np.clip(0.17 - 0.04 * z, 0.05, 0.4))
        while at is not None and at < self.now:
            if rng.random() < self.busy(at.date()):
                extra = [("event", "/search", "query_run")] if rng.random() < 0.6 else []
                if rng.random() < 0.05:
                    extra.append(("event", "/settings/team", "invite_sent"))
                if rng.random() < 0.06:
                    extra.append(("event", "/settings/billing", "billing_viewed"))
                self.visit(app, at, 2 + rng.poisson(3.4), APP_PAGES, extra)
            if rng.random() < stop:
                break
            at += dt.timedelta(days=0.6 + float(rng.exponential(3.2)))
        out.append(app)
        return out

    def deals(self, people, touches):
        """One deal for some people, most of them at a company. Use before the deal helps it, a large sum slows it."""
        rng, by_person = self.rng, {}
        for t in touches:
            by_person.setdefault(t["person_id"], []).append(t)
        able = [p for p in people if p["company_name"] and p["created_at"] < self.now - dt.timedelta(days=6)]
        weight = np.array([math.exp(0.7 * p["_interest"]) * (2.2 if p["source"] == "demo form" else 1) for p in able])
        chosen = rng.choice(len(able), size=min(DEALS, len(able)), replace=False, p=weight / weight.sum())
        rows = []
        for i in chosen:
            p = able[i]
            made = min(p["created_at"] + dt.timedelta(days=2 + float(rng.exponential(9))), self.now - dt.timedelta(hours=float(rng.uniform(3, 60))))
            used = len({t["at"].date() for t in by_person.get(p["person_id"], []) if t["at"] < made})
            seats = int(np.clip(rng.lognormal(math.log(max(4, (p["company_employees"] or 20) ** 0.62)), 0.5), 3, 900))
            amount = float(seats * 12 * self.pick([19, 29, 39], [5, 4, 2]))
            chance = sigmoid(-1.15 + 0.75 * p["_interest"] + 0.38 * min(used, 6) + 0.7 * (p["source"] == "demo form") - 0.35 * math.log(amount / 9000))
            closed = made + dt.timedelta(days=float(np.clip(rng.gamma(4, 9), 7, 130)))
            won = bool(rng.random() < chance) if closed < self.now else None
            plan = "Business" if seats > 60 else "Team"
            rows.append({
                "deal_id": self.id(), "person_id": p["person_id"], "name": f"{p['company_name']}, {plan} for {seats}",
                "stage": "WON" if won else "LOST" if won is False else self.pick(["NEW", "SCREENING", "MEETING", "PROPOSAL"], [2, 3, 4, 3]),
                "amount": amount, "currency": "EUR", "created_at": made, "closed_at": closed if won is not None else None, "won": won,
            })
        return rows

    def traffic(self, links):
        """All visitors by first day, site and source. The known ones are counted from the links, the others are added."""
        known = {}
        for s in links:
            key = (s["first_seen"].date(), s["site"], s["source"])
            known[key] = known.get(key, 0) + 1
        rows, burst = [], self.now.date() - dt.timedelta(days=71)  # one day on a news site's front page
        for i in range(TRAFFIC_DAYS):
            day = self.now.date() - dt.timedelta(days=TRAFFIC_DAYS - 1 - i)
            part = (self.now.hour * 60 + self.now.minute) / 1440 if day == self.now.date() else 1
            base = 230 * self.busy(day) * (0.8 + 0.45 * i / TRAFFIC_DAYS) * part
            for site, sources in ((WWW, {k: v[0] for k, v in WWW_SOURCES.items()}), (APP, {"direct": 0.07, "google.com": 0.03, "github.com": 0.012, "internal": 0.04})):
                for source, share in sources.items():
                    more = 0
                    if not (site == APP and day == self.outage):
                        more = int(self.rng.poisson(base * share))
                    if source == "news.ycombinator.com" and 0 <= (day - burst).days <= 2:
                        more += [1840, 610, 150][(day - burst).days]
                    k = known.get((day, site, source), 0)
                    if more + k:
                        rows.append({"day": day.isoformat(), "site": site, "source": source, "visitors": more + k, "known": k})
        return rows


def make(now, seed=7):
    firm = Firm(now, seed)
    people = firm.people()
    sessions = [s for p in people for s in firm.behaviour(p) if s["touches"]]
    touches = [t for s in sessions for t in s["touches"]]
    links = [{
        "session_id": s["session_id"], "person_id": s["person_id"], "site": s["site"], "how": s["how"],
        "first_seen": min(t["at"] for t in s["touches"]), "last_seen": max(t["at"] for t in s["touches"]),
        "umami_url": f"https://umami.northlog.example/websites/{firm.sites[s['site']]}/sessions/{s['session_id']}", "source": s["source"],
    } for s in sessions]
    deals, traffic = firm.deals(people, touches), firm.traffic(links)
    tables = {
        "people": pd.DataFrame(people).drop(columns=["_interest", "_stays"]),
        "links": pd.DataFrame(links).drop(columns=["source"]),
        "touches": pd.DataFrame(touches), "deals": pd.DataFrame(deals), "traffic": pd.DataFrame(traffic),
    }
    tables["people"]["company_employees"] = tables["people"]["company_employees"].astype("Int64")
    tables["deals"]["won"] = tables["deals"]["won"].astype("boolean")
    for frame, columns in (("people", ["created_at", "synced_at"]), ("links", ["first_seen", "last_seen"]), ("touches", ["at"]), ("deals", ["created_at", "closed_at"])):
        for c in columns:
            tables[frame][c] = pd.to_datetime(tables[frame][c], utc=True).astype("datetime64[us, UTC]")
    return tables


def check(tables, now):
    """The figures that must add up. Raises on the first that does not."""
    p, l, t, d, r = (tables[n] for n in ("people", "links", "touches", "deals", "traffic"))
    ends = t.groupby("session_id")["at"].agg(["min", "max"]).reindex(l.session_id)
    start = r.day.min()
    recent = l[l.first_seen.dt.strftime("%Y-%m-%d") >= start]
    rules = {
        "every key stands once": all(f[k].is_unique for f, k in ((p, "person_id"), (l, "session_id"), (t, "event_id"), (d, "deal_id"))) and not r.duplicated(["day", "site", "source"]).any(),
        "links, touches and deals belong to a person": all(f.person_id.isin(p.person_id).all() for f in (l, t, d)),
        "a link's first and last visit are those of its touches": bool((ends["min"].values == l.first_seen.values).all() and (ends["max"].values == l.last_seen.values).all()),
        "nothing lies in the future": max(p.created_at.max(), t["at"].max(), d.created_at.max(), d.closed_at.max()) <= pd.Timestamp(now),
        "a deal closes after it began": bool((d.dropna(subset=["closed_at"]).closed_at > d.dropna(subset=["closed_at"]).created_at).all()),
        "known visitors in the traffic are the links": int(r.known.sum()) == len(recent),
        "no source knows more visitors than it had": bool((r.known <= r.visitors).all()),
    }
    for rule, holds in rules.items():
        print("  ok   " if holds else "  WRONG", rule)
        if not holds:
            raise SystemExit(f"The example data does not add up: {rule}")
    app = l[l.site == APP].merge(p, on="person_id")
    first = t[t.site == APP].groupby("person_id")["at"].min()
    later = t[(t.site == APP) & (t["at"] >= t.person_id.map(first) + pd.Timedelta(days=1))]
    old = app[app.first_seen <= pd.Timestamp(now) - pd.Timedelta(days=15)]
    back = later[later["at"] < later.person_id.map(first) + pd.Timedelta(days=15)].person_id
    quiet = app[(app.created_at >= pd.Timestamp(now) - pd.Timedelta(days=30)) & (app.first_seen < pd.Timestamp(now) - pd.Timedelta(days=1)) & (app.email_kind == "work") & ~app.person_id.isin(later.person_id)]
    print(f"  accounts with 15 days behind them: {len(old)}, came back: {old.person_id.isin(back).sum()} ({old.person_id.isin(back).mean():.0%})")
    print(f"  deals won: {(d.won == True).sum()}, lost: {(d.won == False).sum()}, open: {d.won.isna().sum()}")  # noqa: E712
    print(f"  went quiet, for today's list: {len(quiet)}")
    www = r[r.site == WWW].groupby("source")[["visitors", "known"]].sum()
    print("  website visitors who are contacts:", ", ".join(f"{s} {v.known / v.visitors:.1%}" for s, v in www.sort_values("visitors", ascending=False).iterrows()))


KEYS = {"people": ["person_id"], "links": ["session_id"], "touches": ["event_id"], "deals": ["deal_id"], "traffic": ["day", "site", "source"]}
WORDS = {
    "people": "Contacts from Twenty that carry a match ID", "links": "Umami visitors who are a known contact",
    "touches": "Page views and events of known contacts", "deals": "Deals from Twenty", "traffic": "All visitors by first day, site and source",
}


def write(tables, prefix):
    import hopsworks

    fs = hopsworks.login().get_feature_store()
    for name, frame in tables.items():
        fg = fs.get_or_create_feature_group(
            name=f"{prefix}_{name}", version=1, primary_key=KEYS[name], online_enabled=False, statistics_config=False,
            description=f"{WORDS[name]}. Example data of hops-dashi: all of it is made up",
        )
        fg.insert(frame, overwrite=True, wait=True)
        print(f"wrote {prefix}_{name}: {len(frame):,} rows", flush=True)


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("--prefix", default="dashi_demo")
    args.add_argument("--now", help="the moment the data ends, such as 2026-01-31T09:00; the present when left out")
    args.add_argument("--dry-run", action="store_true")
    args = args.parse_args()
    if "demo" not in args.prefix:
        raise SystemExit("The prefix must hold the word demo, so that made-up rows never replace a team's own.")
    now = dt.datetime.fromisoformat(args.now).replace(tzinfo=UTC) if args.now else dt.datetime.now(UTC).replace(second=0, microsecond=0)
    tables = make(now)
    if not args.dry_run:
        write(tables, args.prefix)
    print("rows:", ", ".join(f"{n} {len(f):,}" for n, f in tables.items()))
    check(tables, now)
