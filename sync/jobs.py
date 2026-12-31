"""Puts the program and its settings into the Hopsworks project and makes the jobs <prefix>-sync and <prefix>-score.

    python sync/jobs.py [--config dashi.config.json] [--only sync|score]

It starts and schedules nothing.
"""

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from sync.store import read_settings  # noqa: E402

JOBS = {
    "sync": ("sync/sync.py", "python-feature-pipeline", 1.0, 4096, "Reads Umami and Twenty and writes the tables of hops-dashi"),
    "score": ("scorer/score.py", "pandas-training-pipeline", 2.0, 4096, "Trains the first recipe with enough data and writes its scores"),
}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--config", default=str(ROOT / "dashi.config.json"))
    parser.add_argument("--only", choices=JOBS)
    args = parser.parse_args(argv)

    import hopsworks

    prefix = read_settings(args.config)["prefix"]
    project = hopsworks.login()
    files = project.get_dataset_api()
    base = f"Resources/hops-dashi/{prefix}"
    sources = [p for part in ("sync", "scorer") for p in sorted((ROOT / part).rglob("*.py"))]
    folders = {base: None, "Resources/hops-dashi": None}
    for path in sources:
        for parent in path.relative_to(ROOT).parents:
            folders[f"{base}/{parent}" if str(parent) != "." else base] = None
    for folder in sorted(folders):
        if not files.exists(folder):
            files.mkdir(folder)
    for path in sources:
        files.upload(str(path), f"{base}/{path.relative_to(ROOT).parent}", overwrite=True)
    config = Path(args.config)
    if config.name != "dashi.config.json":
        raise ValueError("the settings file must be named dashi.config.json, in a folder of its own for each prefix")
    files.upload(str(config), base, overwrite=True)

    api = project.get_job_api()
    for what, (script, environment, cores, memory, text) in JOBS.items():
        if args.only and what != args.only:
            continue
        name = f"{prefix}-{what}"
        job = api.get_job(name)
        settings = job.config if job else api.get_configuration("PYTHON")
        settings["appPath"] = f"/Projects/{project.backing_name}/{base}/{script}"
        settings["environmentName"] = environment
        settings["resourceConfig"] = {**(settings.get("resourceConfig") or {}), "cores": cores, "memory": memory}
        if job:
            job.config = settings
            job.save()
        else:
            job = api.create_job(name=name, config=settings)
        print(f"{name}: {script} in {environment}. {text}")


if __name__ == "__main__":
    main()
