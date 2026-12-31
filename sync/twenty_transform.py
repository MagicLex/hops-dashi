"""Runs inside Hopsworks' ingestion, on every batch that comes from Twenty, before a row is written.

E-mail addresses end here: `people` reads them only to name their kind and never passes one on.
The sync uploads one copy of this file per table, with the SETTINGS line filled in.
The file stands alone, because the ingestion loads it by its path.
"""

import json
import re

import pandas as pd

try:
    from dlt.destinations.impl.hopsworks_fg import HopsIngestionTransformer
except ImportError:  # outside the ingestion, such as in the tests
    HopsIngestionTransformer = object

SETTINGS = {"kind": "people", "match_field": "id"}

PEOPLE = [
    "person_id", "match_id", "name", "job_title", "company_name", "company_employees",
    "email_kind", "country", "source", "created_at",
]
DEALS = ["deal_id", "person_id", "name", "stage", "amount", "currency", "created_at", "close_date", "updated_at"]

ADDRESS = re.compile(r"[^\s@<>\"',;:/]+@[^\s@<>\"',;:/]+\.[^\s@<>\"',;:/]+")

# Mail services that anybody can sign up to. A name before the first dot stands for all its countries.
FREE_NAMES = {
    "gmail", "googlemail", "yahoo", "ymail", "rocketmail", "hotmail", "outlook", "live", "msn", "icloud", "aol",
    "gmx", "protonmail", "proton", "tutanota", "tuta", "zoho", "zohomail", "yandex", "fastmail", "hey", "mailbox",
    "mailinator", "yopmail", "guerrillamail", "10minutemail", "duck", "hushmail", "rediffmail", "naver", "hanmail",
    "daum", "qq", "163", "126", "sina", "foxmail",
}
FREE_DOMAINS = {
    "me.com", "mac.com", "pm.me", "web.de", "t-online.de", "freenet.de", "mail.com", "mail.ru", "bk.ru", "list.ru",
    "inbox.ru", "rambler.ru", "orange.fr", "free.fr", "laposte.net", "wanadoo.fr", "sfr.fr", "libero.it",
    "virgilio.it", "tiscali.it", "wp.pl", "o2.pl", "onet.pl", "interia.pl", "seznam.cz", "telia.com", "comcast.net",
    "verizon.net", "att.net", "sbcglobal.net", "cox.net", "btinternet.com", "uol.com.br", "bol.com.br", "ukr.net",
}
STUDY = re.compile(
    r"(\.edu$)|(\.edu\.[a-z]{2}$)|(\.ac\.[a-z]{2}$)|(^|[.-])(students?|stud|alumni|alum|univ|uni|university|college|school)[.-]"
    r"|universit|(^|\.)(eth|epfl)\.ch$|(^|\.)kth\.se$"
)


def plain(key):
    return re.sub(r"[^a-z0-9]", "", str(key).lower())


def missing(value):
    return value is None or (not isinstance(value, (dict, list)) and bool(pd.isna(value)))


def field(row, *path):
    """A value of a row by its path, whether the ingestion nests it, keeps it as JSON or flattens it."""
    if isinstance(row, str):
        try:
            row = json.loads(row)
        except ValueError:
            return None
    if not isinstance(row, dict):
        return None
    keys = {plain(k): v for k, v in row.items()}
    joined = keys.get("".join(plain(p) for p in path))
    if not missing(joined):
        return joined
    if len(path) == 1:
        return None
    inner = keys.get(plain(path[0]))
    return None if missing(inner) else field(inner, *path[1:])


def text(value):
    """A value as clean text without any address in it, or None."""
    if missing(value) or isinstance(value, (dict, list)):
        return None
    value = " ".join(ADDRESS.sub("", str(value)).split())
    return value or None


def email_kind(address):
    """work, free, study or none. The address itself goes no further."""
    if missing(address) or "@" not in str(address):
        return "none"
    domain = str(address).strip().lower().rsplit("@", 1)[1].strip(".> ")
    if "." not in domain:
        return "none"
    if domain in FREE_DOMAINS or domain.split(".")[0] in FREE_NAMES:
        return "free"
    return "study" if STUDY.search(domain) else "work"


def country_code(value):
    value = text(value)
    return value.upper() if value and re.fullmatch(r"[A-Za-z]{2}", value) else None


def number(value):
    return None if missing(value) or value == "" else float(value)


def person(row, match_field):
    match = field(row, match_field)
    match = None if missing(match) else str(match).strip()
    if match and ADDRESS.search(match):
        raise ValueError("match_field holds e-mail addresses, which hops-dashi never copies. Choose an ID field.")
    employees = number(field(row, "company", "employees"))
    name = " ".join(p for p in (text(field(row, "name", "firstName")), text(field(row, "name", "lastName"))) if p)
    return {
        "person_id": text(field(row, "id")),
        "match_id": match or None,
        "name": name or None,
        "job_title": text(field(row, "jobTitle")),
        "company_name": text(field(row, "company", "name")),
        "company_employees": None if employees is None else int(employees),
        "email_kind": email_kind(field(row, "emails", "primaryEmail")),
        "country": country_code(field(row, "countryCode")) or country_code(field(row, "country"))
        or country_code(field(row, "company", "address", "addressCountry")),
        "source": (text(field(row, "createdBy", "source")) or "unknown").lower(),
        "created_at": field(row, "createdAt"),
    }


def deal(row):
    micros = number(field(row, "amount", "amountMicros"))
    return {
        "deal_id": text(field(row, "id")),
        "person_id": text(field(row, "pointOfContactId")) or text(field(row, "pointOfContact", "id")),
        "name": text(field(row, "name")),
        "stage": text(field(row, "stage")),
        "amount": None if micros is None else micros / 1e6,
        "currency": text(field(row, "amount", "currencyCode")),
        "created_at": field(row, "createdAt"),
        "close_date": field(row, "closeDate"),
        "updated_at": field(row, "updatedAt"),
    }


def typed(frame):
    """Every column in its table's type, also when no row fills it."""
    for column in frame.columns:
        if column in ("created_at", "close_date", "updated_at"):
            frame[column] = pd.to_datetime(frame[column], utc=True, errors="coerce", format="ISO8601").astype("datetime64[us, UTC]")
        elif column == "company_employees":
            frame[column] = frame[column].astype("Int64")
        elif column == "amount":
            frame[column] = frame[column].astype("Float64")
        else:
            frame[column] = frame[column].astype("string")
    return frame


def reduce_rows(df, settings):
    rows = df.to_dict("records")
    if settings["kind"] == "people":
        out = typed(pd.DataFrame([person(r, settings["match_field"]) for r in rows], columns=PEOPLE))
        # A blank match ID stays, so that the sync can count a page. The sync leaves those people out.
        return out[out.person_id.notna()].reset_index(drop=True)
    out = typed(pd.DataFrame([deal(r) for r in rows], columns=DEALS))
    return out[out.deal_id.notna()].reset_index(drop=True)


class TwentyTransformer(HopsIngestionTransformer):
    def transform(self, df, context):
        out = reduce_rows(df, SETTINGS)
        # Names of columns and counts only: a value of a person never goes into a log.
        print(f"twenty_transform: {len(df)} rows in, {len(out)} out, source columns {sorted(map(str, df.columns))}")
        return out
