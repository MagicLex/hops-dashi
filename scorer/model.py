"""Training, the one test on the newest part, the state and the reasons. Nothing here reads or writes anything."""

import math

import numpy as np
import pandas as pd
from sklearn.base import clone
from sklearn.calibration import CalibratedClassifierCV
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.feature_extraction.text import CountVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, roc_auc_score
from sklearn.model_selection import RepeatedStratifiedKFold, StratifiedKFold, cross_val_score
from sklearn.pipeline import Pipeline, make_pipeline
from sklearn.preprocessing import FunctionTransformer, OneHotEncoder, StandardScaler

from scorer.features import ALWAYS, SEPARATOR

SEED = 7
TEST_SHARE = 0.3
TOP_SHARE = 0.2
LEAST_IN_TRAINING = 20  # of each outcome, after the rows that were still open at the start of the test are gone
LEAST_IN_TEST = 5
SMALLEST_EFFECT = 0.01


def counts(examples):
    known = examples[examples.outcome.notna()]
    positive = int(known.outcome.astype(int).sum())
    return {"rows": len(known), "positive": positive, "negative": len(known) - positive}


def enough(examples, least):
    have = counts(examples)
    return all(have[k] >= least[k] for k in ("rows", "positive", "negative"))


def split(examples):
    """The newest 30% are the test. Training keeps the older rows whose outcome was known when the test began."""
    known = examples[examples.outcome.notna()].sort_values(["starts_at", "person_id"], kind="stable").reset_index(drop=True)
    size = math.ceil(len(known) * TEST_SHARE)
    older, test = known.iloc[:-size], known.iloc[-size:]
    train = older[older.known_at <= test.starts_at.min()]
    return train.reset_index(drop=True), test.reset_index(drop=True)


def can_train(train, test):
    def least(part):
        positive = int(part.outcome.astype(int).sum())
        return min(positive, len(part) - positive)

    return least(train) >= LEAST_IN_TRAINING and least(test) >= LEAST_IN_TEST


def prepare(numbers, categories, scaled):
    numeric = make_pipeline(FunctionTransformer(np.log1p, feature_names_out="one-to-one"), StandardScaler()) if scaled else "passthrough"
    return ColumnTransformer([
        ("numbers", numeric, list(numbers)),
        ("categories", OneHotEncoder(handle_unknown="infrequent_if_exist", min_frequency=15), list(categories)),
        ("tokens", CountVectorizer(binary=True, lowercase=False, token_pattern=rf"[^{SEPARATOR}]+", min_df=15), "tokens"),
    ], sparse_threshold=0)


def candidates(numbers, categories):
    """Kinds of model that hold up on some hundred rows, each with a few settings. The plainest comes first."""
    def pipe(model, scaled=False):
        return Pipeline([("prepare", prepare(numbers, categories, scaled)), ("model", model)])

    found = [
        ("logistic regression", {"C": c}, pipe(LogisticRegression(C=c, max_iter=5000), scaled=True))
        for c in (0.003, 0.03, 0.3)
    ]
    found += [
        ("random forest", {"n_estimators": 300, "min_samples_leaf": leaf},
         pipe(RandomForestClassifier(300, min_samples_leaf=leaf, max_features="sqrt", random_state=SEED, n_jobs=-1)))
        for leaf in (5, 15)
    ]
    found += [
        ("boosted trees", {"max_iter": rounds, "learning_rate": 0.05, "max_leaf_nodes": 4},
         pipe(HistGradientBoostingClassifier(max_iter=rounds, learning_rate=0.05, max_leaf_nodes=4, min_samples_leaf=15, random_state=SEED)))
        for rounds in (40, 120)
    ]
    return found


def choose(train, numbers, categories, repeats=4):
    """The candidate with the best AUC by cross-validation on the training part alone."""
    y = train.outcome.astype(int)
    folds = RepeatedStratifiedKFold(n_splits=5, n_repeats=repeats, random_state=SEED)
    trials = []
    for name, params, model in candidates(numbers, categories):
        scores = cross_val_score(model, train, y, cv=folds, scoring="roc_auc", error_score="raise")
        trials.append({"candidate": name, "params": params, "cv_auc": float(scores.mean()), "model": model})
    return max(trials, key=lambda t: t["cv_auc"]), trials


def calibrate(model, train):
    """Fitted on the whole training part, its scores turned into chances by rows that each fold had not seen."""
    folds = StratifiedKFold(5, shuffle=True, random_state=SEED)
    return CalibratedClassifierCV(clone(model), method="sigmoid", cv=folds, ensemble=False).fit(train, train.outcome.astype(int))


def chance(model, rows):
    return model.predict_proba(rows)[:, 1]


def top_hits(score, outcome, size):
    """How many of the best `size` rows are right. Rows that tie at the edge share the places that are left."""
    score, outcome = np.asarray(score, float), np.asarray(outcome, int)
    edge = np.sort(score)[::-1][size - 1]
    above, tied = score > edge, score == edge
    return int(round(outcome[above].sum() + outcome[tied].mean() * (size - above.sum())))


def auc_interval(outcome, score, rounds=2000):
    """95% by drawing the test rows again and again."""
    outcome, score = np.asarray(outcome, int), np.asarray(score, float)
    rng = np.random.default_rng(SEED)
    found = []
    while len(found) < rounds:
        pick = rng.integers(0, len(outcome), len(outcome))
        if 0 < outcome[pick].sum() < len(pick):
            found.append(roc_auc_score(outcome[pick], score[pick]))
    return tuple(float(v) for v in np.percentile(found, [2.5, 97.5]))


def state(auc_low, hits, baseline_hits):
    """The contract's rule, without exception."""
    return "live" if auc_low > 0.5 and hits > baseline_hits else "trial"


def evaluate(model, train, test, baseline):
    outcome, score = test.outcome.astype(int), chance(model, test)
    low, high = auc_interval(outcome, score)
    size = max(1, round(len(test) * TOP_SHARE))
    hits, rule = top_hits(score, outcome, size), top_hits(test[baseline], outcome, size)
    return {
        "state": state(low, hits, rule),
        "train_rows": len(train), "train_positive": int(train.outcome.astype(int).sum()),
        "test_rows": len(test), "test_positive": int(outcome.sum()),
        "auc": float(roc_auc_score(outcome, score)), "auc_low": low, "auc_high": high,
        "top_rows": size, "top_hits": hits, "baseline_hits": rule,
        "baseline_auc": float(roc_auc_score(outcome, test[baseline])),
        "brier": float(brier_score_loss(outcome, score)),
        "baseline_brier": float(brier_score_loss(outcome, np.full(len(test), train.outcome.astype(int).mean()))),
    }


def note(found, recipe):
    text = (
        f"Of the {found['top_rows']} {recipe.WHO} that it put first in the newest part, {found['top_hits']} {recipe.RIGHT}; "
        f"the plain rule ({recipe.BASELINE_NAME}) found {found['baseline_hits']}."
    )
    return text if found["state"] == "live" else text + " So it is a trial."


def usual(train, numbers, categories):
    """The usual row that a reason is measured against."""
    return {**{c: float(train[c].median()) for c in numbers}, **{c: str(train[c].mode().iloc[0]) for c in categories}}


def vocabulary(model):
    fitted = model.calibrated_classifiers_[0].estimator
    return set(fitted.named_steps["prepare"].named_transformers_["tokens"].vocabulary_) - {ALWAYS}


def reasons(model, rows, usual_row, recipe, most=3):
    """How the chance changes when one thing about a person is made usual, or one thing they did is taken away."""
    if not len(rows):
        return []
    known, changed, told = vocabulary(model), [], []
    for at, row in enumerate(rows.to_dict("records")):
        for column, value in usual_row.items():
            if row[column] != value:
                changed.append({**row, column: value})
                told.append((at, recipe.SAY[column](row[column])))
        parts = row["tokens"].split(SEPARATOR)
        for token in parts:
            if token in known:
                changed.append({**row, "tokens": SEPARATOR.join(p for p in parts if p != token)})
                told.append((at, recipe.say_token(*token.split(":", 1))))
    found = [[] for _ in range(len(rows))]
    if changed:
        base, without = chance(model, rows), chance(model, pd.DataFrame(changed))
        for (at, text), other in zip(told, without):
            effect = round(float(base[at] - other), 2)
            if abs(effect) >= SMALLEST_EFFECT:
                found[at].append({"text": text[0].upper() + text[1:], "effect": effect})
    return [sorted(f, key=lambda r: -abs(r["effect"]))[:most] for f in found]
