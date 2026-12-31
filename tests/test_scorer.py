"""The scorer on made-up rows. No network and no login."""

import json

import numpy as np
import pandas as pd
import pytest

from scorer import model as m
from scorer.chart import found_from_the_top
from scorer.features import page_group
from scorer.recipes import ORDER, account_returns, deal_won
from scorer.score import frame_of, ready, too_few_row

START = pd.Timestamp("2030-01-01 09:00", tz="UTC")
AS_OF = pd.Timestamp("2030-12-01", tz="UTC")
HOUR = pd.Timedelta(hours=1)
DAY = pd.Timedelta(days=1)


def person(i, created=START):
    return {"person_id": i, "match_id": "m" + i, "email_kind": "work", "created_at": created}


def touch(i, person_id, at, session=None, kind="page", name="Home", path="/home", source="direct"):
    session = session or "s" + person_id
    return {"event_id": i, "session_id": session, "visit_id": f"{session}-{at:%m%d}", "person_id": person_id, "at": at,
            "site": "app.example.com", "kind": kind, "name": name, "path": path, "source": source}


DEAL_COLUMNS = ["deal_id", "person_id", "created_at", "closed_at", "won"]


def tables(people, touches, links=None, deals=()):
    sessions = {t["session_id"]: t["person_id"] for t in touches}
    how = links or {}
    return {
        "people": pd.DataFrame(people),
        "touches": pd.DataFrame(touches),
        "links": pd.DataFrame([{"session_id": s, "person_id": p, "how": how.get(s, "id")} for s, p in sessions.items()]),
        "deals": pd.DataFrame(list(deals), columns=DEAL_COLUMNS),
    }


def returns(people, touches, as_of=AS_OF, links=None):
    return frame_of(account_returns, tables(people, touches, links), as_of).set_index("person_id")


def test_nothing_from_after_day_one_is_in_the_features():
    day_one = [touch("e1", "a", START), touch("e2", "a", START + 5 * HOUR, kind="event", name="import")]
    later = [
        touch("e3", "a", START + 24 * HOUR, kind="event", name="pay", path="/billing", source="news"),
        touch("e4", "a", START + 3 * DAY, session="web", path="/prices"),
    ]
    links = {"web": "bridge"}
    alone = returns([person("a")], day_one).loc["a"]
    whole = returns([person("a")], day_one + later, links=links).loc["a"]
    features = [*account_returns.NUMBERS, *account_returns.CATEGORIES, "tokens"]
    assert list(alone[features]) == list(whole[features])
    assert (alone.outcome, whole.outcome) == (0, 1)
    assert "pay" not in whole.tokens and whole.events == 2 and whole.asked_at == START + DAY


def test_a_contact_made_after_day_one_does_not_tell_its_kind_of_email():
    got = returns([person("a", START + 2 * DAY)], [touch("e1", "a", START)])
    assert got.loc["a", "email_kind"] == "unknown"


@pytest.mark.parametrize("after, outcome", [(23 * HOUR, 0), (24 * HOUR, 1), (14 * DAY, 1), (15 * DAY, 0)])
def test_a_return_lies_between_day_2_and_day_15(after, outcome):
    assert returns([person("a")], [touch("e1", "a", START), touch("e2", "a", START + after)]).loc["a", "outcome"] == outcome


def test_old_contacts_are_no_new_accounts_and_open_ones_are_scored():
    people = [person("old", START - 40 * DAY), person("new"), person("young")]
    touches = [touch("e1", "old", START), touch("e2", "new", START), touch("e3", "young", START + 10 * DAY)]
    people[2]["created_at"] = START + 10 * DAY
    got = returns(people, touches, as_of=START + 16 * DAY)
    assert set(got.index) == {"new", "young"}
    assert got.loc["new", "to_score"] == 0 and got.loc["young", "to_score"] == 1 and pd.isna(got.loc["young", "outcome"])
    assert "new" not in returns(people, touches, as_of=START + 23 * HOUR).index  # its day one is not over


def test_a_visit_over_the_bridge_counts_as_before_and_not_as_the_first():
    touches = [touch("w", "a", START - 9 * DAY, session="web"), touch("e1", "a", START)]
    got = returns([person("a")], touches, links={"web": "bridge"}).loc["a"]
    assert got.starts_at == START and got.visits_before == 1 and got.events == 1


def test_a_deal_is_judged_by_what_came_before_it():
    touches = [touch("e1", "a", START), touch("e2", "a", START + 9 * DAY, kind="event", name="pay"), touch("e0", "a", START - 50 * DAY)]
    deals = [("d1", "a", START + 5 * DAY, START + 20 * DAY, True), ("d2", "a", START + 6 * DAY, None, None), ("d3", "zz", START, None, None)]
    got = frame_of(deal_won, tables([person("a")], touches, deals=deals), AS_OF).set_index("example_id")
    assert set(got.index) == {"d1", "d2"}  # d3 has no contact that is known
    assert got.loc["d1", "events"] == 1 and "pay" not in got.loc["d1", "tokens"]
    assert got.loc["d1", "outcome"] == 1 and got.loc["d1", "known_at"] == START + 20 * DAY
    assert pd.isna(got.loc["d2", "outcome"]) and got.loc["d2", "to_score"] == 1


def test_the_split_is_by_time_and_training_ends_before_the_test_begins():
    rows = pd.DataFrame({"person_id": [f"{i:03}" for i in range(100)], "starts_at": [START + i * DAY for i in range(100)],
                         "outcome": [i % 2 for i in range(100)]}).sample(frac=1, random_state=1)
    rows["known_at"] = rows.starts_at + 15 * DAY
    past, newest = m.split(rows)
    assert len(newest) == 30 and newest.starts_at.min() == START + 70 * DAY
    assert past.known_at.max() <= newest.starts_at.min() and len(past) == 56


def learnable(count, signal):
    """Accounts one per 6 hours. With a signal, those who import on day one come back more often."""
    rng = np.random.default_rng(3)
    people, touches = [], []
    for i in range(count):
        who, at = f"p{i:04}", START + i * 6 * HOUR
        people.append(person(who, at))
        for k in range(rng.integers(1, 9)):
            touches.append(touch(f"{who}-{k}", who, at + k * pd.Timedelta(minutes=3)))
        imports = rng.random() < 0.4
        if imports:
            touches.append(touch(f"{who}-i", who, at + HOUR, kind="event", name="import"))
        if rng.random() < ((0.85 if imports else 0.05) if signal else 0.35):
            touches.append(touch(f"{who}-r", who, at + 4 * DAY))
    return people, touches


def run(count, signal):
    rows = ready(frame_of(account_returns, tables(*learnable(count, signal)), START + count * 6 * HOUR), account_returns)
    past, newest = m.split(rows)
    best, _ = m.choose(past, account_returns.NUMBERS, account_returns.CATEGORIES, repeats=1)
    fitted = m.calibrate(best["model"], past)
    return rows, past, fitted, m.evaluate(fitted, past, newest, account_returns.BASELINE)


def test_live_with_reasons_in_plain_words():
    rows, past, fitted, found = run(500, signal=True)
    assert found["state"] == "live" and found["auc_low"] > 0.5 and found["top_hits"] > found["baseline_hits"]
    still_open = rows[rows.to_score == 1].reset_index(drop=True)
    told = m.reasons(fitted, still_open, m.usual(past, account_returns.NUMBERS, account_returns.CATEGORIES), account_returns)
    assert len(told) == len(still_open) and max(map(len, told)) <= 3
    imported = [t for t, k in zip(told, still_open.tokens) if "event:import" in k]
    assert imported and all(any("import" in r["text"] or "action" in r["text"] for r in t) for t in imported)
    assert all(r["effect"] != 0 for t in told for r in t)
    json.dumps(told)
    assert "trial" not in m.note(found, account_returns)
    assert ((m.chance(fitted, rows) >= 0) & (m.chance(fitted, rows) <= 1)).all()


def test_trial_when_nothing_can_be_learned():
    *_, found = run(500, signal=False)
    assert found["state"] == "trial" and m.note(found, account_returns).endswith("So it is a trial.")


@pytest.mark.parametrize("low, hits, rule, state", [
    (0.51, 9, 8, "live"), (0.50, 9, 8, "trial"), (0.59, 8, 8, "trial"), (0.59, 7, 8, "trial"), (0.4, 9, 8, "trial")])
def test_the_rule_of_the_state(low, hits, rule, state):
    assert m.state(low, hits, rule) == state


def test_too_few():
    rows = frame_of(account_returns, tables(*learnable(60, True)), AS_OF)
    assert not m.enough(rows, account_returns.LEAST)
    row = too_few_row(m.counts(rows), account_returns.too_few(m.counts(rows)))
    assert row["state"] == "too_few" and row["train_rows"] == 60 and "auc" not in row
    none = frame_of(deal_won, tables([person("a")], [touch("e1", "a", START)]), AS_OF)
    assert len(none) == 0 and not m.enough(none, deal_won.LEAST)
    assert deal_won.too_few(m.counts(none)).endswith("there are 0 and 0.")


def test_the_order_and_the_limits_of_the_contract():
    assert [r.NAME for r in ORDER] == ["deal_won", "account_returns"]
    assert deal_won.LEAST["positive"] == deal_won.LEAST["negative"] == 50
    assert account_returns.LEAST["rows"] == 300 and account_returns.LEAST["positive"] == 50


def test_ties_share_the_places_that_are_left():
    assert m.top_hits([3, 2, 2, 2, 2], [1, 1, 1, 0, 0], 3) == 2
    assert found_from_the_top([1, 1], [0, 1]).tolist() == [0.5, 1.0]


def test_an_id_in_a_path_names_nobody():
    assert page_group("/teams/42ab/settings/keys") == "/teams/…/settings" and page_group("/") == "/"
