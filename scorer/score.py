"""Runs the first recipe that has enough data and writes <prefix>_scores and <prefix>_score_runs.

    python scorer/score.py [--config dashi.config.json] [--prefix dashi_demo] [--step all|train|score]

train  makes the recipe's table and feature view, picks and tests a model and registers it with its metrics
score  takes the newest registered model and scores who is open now
It prints counts only.
"""

import argparse
import json
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import joblib  # noqa: E402
import pandas as pd  # noqa: E402

from scorer import model as m  # noqa: E402
from scorer.chart import model_chart  # noqa: E402
from scorer.features import times  # noqa: E402
from scorer.recipes import ORDER  # noqa: E402
from sync import store  # noqa: E402

READS = ("people", "links", "touches", "deals")
HELPERS = ["person_id", "starts_at", "known_at", "to_score"]
WHOLE = {"events", "actions", "different_actions", "different_pages", "visits", "visits_before", "active_days"}


def example_columns(recipe):
    return {
        "example_id": ("string", "The account or the deal"),
        "person_id": ("string", "The ID of the person in Twenty"),
        "starts_at": ("timestamp", "The first visit, or when the deal was made"),
        "asked_at": ("timestamp", "The features hold nothing from after this time"),
        "known_at": ("timestamp", "When the outcome is known"),
        "to_score": ("bigint", "1 while the outcome is open"),
        **{c: ("bigint" if c in WHOLE else "double", told) for c, told in recipe.NUMBERS.items()},
        **{c: ("string", told) for c, told in recipe.CATEGORIES.items()},
        "tokens": ("string", "What was done and opened, once each"),
        "outcome": ("bigint", f"1 for those that {recipe.RIGHT}, empty while it is open"),
    }


def frame_of(recipe, tables, as_of):
    columns = example_columns(recipe)
    return store.typed(pd.DataFrame(recipe.examples(tables, as_of), columns=list(columns)), columns)


def feature_view(fs, prefix, recipe, examples, parents):
    name = f"{prefix}_{recipe.NAME}"
    columns = example_columns(recipe)
    fg = store.group(
        fs, f"{name}_examples", f"What the recipe {recipe.NAME} learns from and scores. {recipe.QUESTION}",
        ["example_id"], columns, event_time="asked_at", parents=parents,
    )
    fg.insert(examples, overwrite=True)
    return fs.get_or_create_feature_view(
        name=name, version=1, description=recipe.QUESTION, labels=["outcome"],
        query=fg.select([c for c in columns if c not in ("example_id", "asked_at")]),
        training_helper_columns=HELPERS, inference_helper_columns=HELPERS,
    )


def ready(frame, recipe):
    """What a feature view gives back, in the types that the model takes."""
    out = frame.copy()
    for column in recipe.NUMBERS:
        out[column] = out[column].astype("float64")
    for column in (*recipe.CATEGORIES, "tokens", "person_id"):
        out[column] = out[column].astype("object").where(out[column].notna(), "unknown").astype(str)
    for column in ("starts_at", "known_at"):
        out[column] = times(out[column])
    return out.sort_values(["starts_at", "person_id"], kind="stable").reset_index(drop=True)


def train(project, view, recipe, name):
    """Picks on the training part, tests once on the newest part, registers. None when a part is too small."""
    X, y = view.training_data(training_helper_columns=True, statistics_config=False)
    data_version = view.get_last_accessed_training_dataset()
    rows = ready(X.assign(outcome=y["outcome"]), recipe)
    past, newest = m.split(rows)
    print(f"{name}: {len(past)} rows to learn from, {len(newest)} newest to test on", flush=True)
    if not m.can_train(past, newest):
        return None
    began = datetime.now(timezone.utc)
    best, trials = m.choose(past, recipe.NUMBERS, recipe.CATEGORIES)
    for t in trials:
        print(f"  {t['candidate']} {t['params']}: AUC {t['cv_auc']:.3f} by cross-validation", flush=True)
    fitted = m.calibrate(best["model"], past)
    found = m.evaluate(fitted, past, newest, recipe.BASELINE)
    metrics = {k: float(v) for k, v in {**found, "cv_auc": best["cv_auc"]}.items() if k != "state"}
    evaluation = {
        **found, "baseline_name": recipe.BASELINE_NAME, "note": m.note(found, recipe),
        "usual": m.usual(past, recipe.NUMBERS, recipe.CATEGORIES),
    }
    run = {
        "experiment": name, "run_id": f"{name}-{began:%Y%m%dT%H%M%S}", "sweep_id": f"{name}-{began:%Y%m%dT%H%M%S}",
        "candidate": best["candidate"], "params": best["params"], "metric": "cv_auc", "metric_goal": "max", "status": "finished",
        "started": began.isoformat(), "finished": datetime.now(timezone.utc).isoformat(), "seed": m.SEED,
        "training_dataset_version": data_version,
        "trials": [{**{k: v for k, v in t.items() if k != "model"}, "status": "finished"} for t in trials],
    }
    with tempfile.TemporaryDirectory() as folder:
        joblib.dump(fitted, f"{folder}/model.joblib")
        Path(folder, "evaluation.json").write_text(json.dumps(evaluation, indent=1))
        Path(folder, "run.json").write_text(json.dumps(run, indent=1))
        model_chart(folder, m.chance(fitted, newest), newest[recipe.BASELINE], newest.outcome.astype(int), found, recipe)
        saved = project.get_model_registry().python.create_model(
            name=name, metrics=metrics, feature_view=view, training_dataset_version=data_version,
            description=f"{recipe.QUESTION} {best['candidate'].capitalize()}, calibrated. State: {found['state']}.",
        )
        saved.save(folder, keep_original_files=True)
    print(f"{name}: version {saved.version} registered, {best['candidate']}, {evaluation['note']}", flush=True)
    return saved


def newest_model(project, name):
    found = project.get_model_registry().get_models(name)
    if not found:
        raise RuntimeError(f"no model {name} is registered yet: run the step train first")
    return max(found, key=lambda one: one.version)


def score(view, recipe, registered, run_id, now):
    """Scores of those whose outcome is still open, from the registered files alone."""
    folder = Path(registered.download())
    fitted = joblib.load(folder / "model.joblib")
    evaluation = json.loads((folder / "evaluation.json").read_text())
    rows = ready(view.get_batch_data(inference_helper_columns=True), recipe)
    # A person has one score: with two open deals it is that of the newest.
    rows = rows[rows.to_score == 1].drop_duplicates("person_id", keep="last").reset_index(drop=True)
    told = m.reasons(fitted, rows, evaluation.pop("usual"), recipe)
    scores = pd.DataFrame({
        "person_id": rows.person_id, "recipe": recipe.NAME, "run_id": run_id,
        "score": m.chance(fitted, rows) if len(rows) else [], "reasons": [json.dumps(t, ensure_ascii=False) for t in told], "scored_at": now,
    })
    return scores, {**evaluation, "model_name": registered.name, "model_version": registered.version}


def too_few_row(counts, text):
    return {"state": "too_few", "train_rows": counts["rows"], "train_positive": counts["positive"], "test_rows": 0, "test_positive": 0, "note": text}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--config", default=str(ROOT / "dashi.config.json"))
    parser.add_argument("--prefix", help="another set of the same tables, in place of the settings' own")
    parser.add_argument("--step", choices=("all", "train", "score"), default="all")
    # Hopsworks adds these two to a scheduled run.
    parser.add_argument("-start_time", help=argparse.SUPPRESS)
    parser.add_argument("-end_time", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)

    import hopsworks

    prefix = args.prefix or store.read_settings(args.config)["prefix"]
    project = hopsworks.login()
    fs = project.get_feature_store()
    groups = [fs.get_feature_group(f"{prefix}_{t}", 1) for t in READS]
    tables = {t: g.read() for t, g in zip(READS, groups)}
    now = datetime.now(timezone.utc)
    # An outcome counts up to the time of the copy: what came after it has not been seen.
    as_of = min(times(tables["people"].synced_at).max(), pd.Timestamp(now)) if len(tables["people"]) else pd.Timestamp(now)

    runs, scores = [], None
    for recipe in ORDER:
        run = {"run_id": f"{recipe.NAME}-{now:%Y%m%dT%H%M%SZ}", "recipe": recipe.NAME, "scored_at": now, "baseline_name": recipe.BASELINE_NAME}
        examples = frame_of(recipe, tables, as_of)
        counts = m.counts(examples)
        print(f"{recipe.NAME}: {counts}", flush=True)
        if not m.enough(examples, recipe.LEAST):
            runs.append({**run, **too_few_row(counts, recipe.too_few(counts))})
            continue
        name = f"{prefix}_{recipe.NAME}"
        view = feature_view(fs, prefix, recipe, examples, groups)
        registered = train(project, view, recipe, name) if args.step in ("all", "train") else newest_model(project, name)
        if registered is None:
            text = f"Too few {recipe.WHO} have a known outcome before the newest part begins, or too few of either kind."
            runs.append({**run, **too_few_row(counts, text)})
            continue
        if args.step == "train":
            return
        scores, found = score(view, recipe, registered, run["run_id"], now)
        runs.append({**run, **found})
        break

    # The table of scores holds the newest run alone. Without a model it is empty, so that no old score stands.
    if scores is None:
        scores = pd.DataFrame(columns=list(store.TABLES["scores"][2]))
    store.write(fs, prefix, "scores", scores, parents=groups)
    columns = list(store.TABLES["score_runs"][2])
    store.write(fs, prefix, "score_runs", pd.DataFrame(runs, columns=columns), replace=False, parents=groups)
    for run in runs:
        print(f"{run['recipe']}: {run['state']}. {run['note']}", flush=True)


if __name__ == "__main__":
    main()
