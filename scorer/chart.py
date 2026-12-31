"""One picture for the registry: how many right ones the model finds from the top, beside the plain rule."""

from pathlib import Path

import numpy as np


def found_from_the_top(score, outcome):
    """The right ones among the best 1, 2, 3 ... rows. Rows with one score share theirs evenly."""
    score, outcome = np.asarray(score, float), np.asarray(outcome, float)
    order = np.argsort(-score, kind="stable")
    _, level = np.unique(-score[order], return_inverse=True)
    mean = np.bincount(level, outcome[order]) / np.bincount(level)
    return np.cumsum(mean[level])


def model_chart(model_dir, score, rule, outcome, found, recipe):
    from matplotlib.figure import Figure

    size = np.arange(1, len(outcome) + 1)
    fig = Figure(figsize=(8, 4.2), layout="constrained")
    ax = fig.subplots()
    ax.plot(size, found_from_the_top(rule, outcome), color="#8a8a8a", lw=2, label=f"the plain rule: {recipe.BASELINE_NAME}")
    ax.plot(size, found_from_the_top(score, outcome), color="#1b7d5e", lw=2, label="the model")
    ax.plot([0, len(outcome)], [0, found["test_positive"]], color="#252525", lw=1, ls="--", label="picked by chance")
    ax.axvline(found["top_rows"], color="#d4d4d4", lw=1)
    ax.set(xlabel=f"{recipe.WHO} looked at, from the top", ylabel=f"of these, {recipe.RIGHT}", xlim=(0, len(outcome)), ylim=(0, None))
    ax.spines[["top", "right"]].set_visible(False)
    ax.legend(frameon=False, fontsize=8, loc="lower right")
    fig.suptitle(
        f"{found['top_hits']} of the best {found['top_rows']} {recipe.RIGHT}; the plain rule finds {found['baseline_hits']}\n"
        f"{found['test_rows']} test rows, AUC {found['auc']:.2f} ({found['auc_low']:.2f} to {found['auc_high']:.2f})",
        x=0.01, ha="left", fontsize=12, fontweight="bold",
    )
    out = Path(model_dir) / "images" / "model_chart.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out, dpi=160)
    return out
