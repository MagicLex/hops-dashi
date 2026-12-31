"""The tables of the contract in Hopsworks: their columns, and how one is written."""

import json
from pathlib import Path

import pandas as pd

TABLES = {
    "people": ("One row per Twenty person who has a match ID", ["person_id"], {
        "person_id": ("string", "The ID of the person in Twenty"),
        "match_id": ("string", "The value of the match field"),
        "name": ("string", "As in Twenty, may be empty"),
        "job_title": ("string", "May be empty"),
        "company_name": ("string", "May be empty"),
        "company_employees": ("bigint", "May be empty"),
        "email_kind": ("string", "work, free, study or none. The address is never copied"),
        "country": ("string", "Two letters, may be empty"),
        "source": ("string", "How the contact came into Twenty"),
        "created_at": ("timestamp", "When the contact was made"),
        "twenty_url": ("string", "Opens the person in Twenty"),
        "synced_at": ("timestamp", "When this row was read"),
    }),
    "links": ("One row per Umami visitor who is a known person", ["session_id"], {
        "session_id": ("string", "The session in Umami"),
        "person_id": ("string", "The ID of the person in Twenty"),
        "site": ("string", "The domain of the site"),
        "how": ("string", "id (the match ID itself) or bridge"),
        "first_seen": ("timestamp", "First event of the session"),
        "last_seen": ("timestamp", "Last event of the session"),
        "umami_url": ("string", "Opens the visitor in Umami"),
    }),
    "touches": ("Every page view and event of a known person", ["event_id"], {
        "event_id": ("string", "The event in Umami"),
        "session_id": ("string", "The session in Umami"),
        "visit_id": ("string", "The visit in Umami"),
        "person_id": ("string", "The ID of the person in Twenty"),
        "at": ("timestamp", "When it happened"),
        "site": ("string", "The domain of the site"),
        "kind": ("string", "page or event"),
        "name": ("string", "The name of the event, or the title of the page"),
        "path": ("string", "Without its query"),
        "source": ("string", "Where the visit came from"),
    }),
    "deals": ("The deals of Twenty", ["deal_id"], {
        "deal_id": ("string", "The ID of the deal in Twenty"),
        "person_id": ("string", "The contact of the deal"),
        "name": ("string", "As in Twenty"),
        "stage": ("string", "As in Twenty"),
        "amount": ("double", "In its currency"),
        "currency": ("string", "Three letters"),
        "created_at": ("timestamp", "When the deal was made"),
        "closed_at": ("timestamp", "When it was won or lost, empty while it is open"),
        "won": ("boolean", "Empty while the deal is open"),
    }),
    "traffic": ("All visitors by day, site and source, known or not", ["day", "site", "source"], {
        "day": ("string", "YYYY-MM-DD, UTC"),
        "site": ("string", "The domain of the site"),
        "source": ("string", "utm_source, else the referrer, internal or direct"),
        "visitors": ("bigint", "Umami sessions first seen that day"),
        "known": ("bigint", "Of these, linked to a person"),
    }),
    "scores": ("The newest score of a person", ["person_id", "recipe"], {
        "person_id": ("string", "The ID of the person in Twenty"),
        "recipe": ("string", "deal_won or account_returns"),
        "run_id": ("string", "The run that made it"),
        "score": ("double", "0 to 1, a calibrated chance"),
        "reasons": ("string", "JSON, at most 3 of text and effect in points of chance"),
        "scored_at": ("timestamp", "When it was made"),
    }),
    "score_runs": ("Every run of the scorer, with how often it was right", ["run_id"], {
        "run_id": ("string", "One run of one recipe"),
        "recipe": ("string", "deal_won or account_returns"),
        "model_name": ("string", "The model in the registry, empty when there is none"),
        "model_version": ("bigint", "Its version"),
        "scored_at": ("timestamp", "When the run was made"),
        "state": ("string", "live, trial or too_few"),
        "train_rows": ("bigint", "Rows of the training part"),
        "train_positive": ("bigint", "Of these, with the outcome"),
        "test_rows": ("bigint", "Rows of the newest part"),
        "test_positive": ("bigint", "Of these, with the outcome"),
        "auc": ("double", "On the newest part"),
        "auc_low": ("double", "Low end of its 95% interval"),
        "auc_high": ("double", "High end of its 95% interval"),
        "top_rows": ("bigint", "The best fifth of the newest part"),
        "top_hits": ("bigint", "How many of these had the outcome"),
        "baseline_name": ("string", "The plain rule that it is held against"),
        "baseline_hits": ("bigint", "What that rule finds in as many rows"),
        "note": ("string", "One plain sentence for the user"),
    }),
}


def read_settings(path):
    settings = json.loads(Path(path).read_text())
    for part, keys in {"umami": ("data_source", "sites", "public_url"), "twenty": ("data_source", "public_url", "match_field")}.items():
        missing = [k for k in keys if not settings.get(part, {}).get(k)]
        if missing:
            raise ValueError(f"{path}: {part} lacks {', '.join(missing)}")
    if not settings.get("prefix"):
        raise ValueError(f"{path}: prefix is missing")
    return settings


def typed(frame, columns):
    """The columns of a table in its order and types. A column that no row fills keeps its type."""
    out = pd.DataFrame(index=frame.index)
    for name, (kind, _) in columns.items():
        values = frame[name]
        if kind == "timestamp":
            out[name] = pd.to_datetime(values, utc=True).astype("datetime64[us, UTC]")
        elif kind == "string":
            out[name] = values.astype("string")
        else:
            out[name] = values.astype({"bigint": "Int64", "double": "Float64", "boolean": "boolean"}[kind])
    return out.reset_index(drop=True)


def group(fs, name, text, keys, columns, event_time=None, parents=None):
    """The table by its name, made when it is not there, also before it has a row."""
    from hsfs.feature import Feature

    fg = fs.get_or_create_feature_group(
        name=name, version=1, description=text, primary_key=keys, event_time=event_time, online_enabled=False,
        statistics_config=False, features=[Feature(c, kind, description=told) for c, (kind, told) in columns.items()],
        parents=parents or [],
    )
    if fg.id is None:
        fg.save()
    return fg


def write(fs, prefix, table, frame, replace=True, parents=None):
    text, keys, columns = TABLES[table]
    fg = group(fs, f"{prefix}_{table}", text, keys, columns, parents=parents)
    rows = typed(frame, columns)
    if rows.duplicated(keys).any():
        raise ValueError(f"{prefix}_{table}: two rows with one key")
    if len(rows) or replace:
        fg.insert(rows, overwrite=replace)
    print(f"{prefix}_{table}: {len(rows)} rows written", flush=True)
    return fg
