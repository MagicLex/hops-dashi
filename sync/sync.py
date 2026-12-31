"""Reads Umami and Twenty and writes <prefix>_people, _links, _touches, _deals and _traffic.

    python sync/sync.py [--config dashi.config.json] [--keep-twenty]

--keep-twenty takes the copy of Twenty from the run before, for a new match or new Umami sites without a new copy.
It prints counts only.
"""

import argparse
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from sync import build, store, twenty, umami  # noqa: E402


def read_umami(fs, settings):
    """Each query as a mount. A mount whose query no longer fits the settings is made again."""
    from hsfs.core.data_source import DataSource

    connector = fs.get_data_source(settings["umami"]["data_source"]).storage_connector
    found = {}
    for name, (query, keys, text) in umami.mounts(settings).items():
        fg = fs.get_external_feature_group(name, 1)
        if fg is not None and " ".join(fg.data_source.query.split()) != query:
            fg.delete()  # a mount holds no rows, and this name is the sync's own
            fg = None
        if fg is None:
            fg = fs.create_external_feature_group(
                name=name, version=1, description=text, primary_key=keys, online_enabled=False, statistics_config=False,
                data_source=DataSource(query=query, storage_connector=connector),
            )
            fg.save()
        found[name.removeprefix(f"{settings['prefix']}_umami_")] = fg.read()
        print(f"{name}: {len(found[name.removeprefix(settings['prefix'] + '_umami_')])} rows read", flush=True)
    return found


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--config", default=str(ROOT / "dashi.config.json"))
    parser.add_argument("--keep-twenty", action="store_true")
    # Hopsworks adds these two to a scheduled run.
    parser.add_argument("-start_time", help=argparse.SUPPRESS)
    parser.add_argument("-end_time", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)

    import hopsworks

    settings = store.read_settings(args.config)
    prefix, sites = settings["prefix"], settings["umami"]["sites"]
    project = hopsworks.login()
    fs = project.get_feature_store()
    now = datetime.now(timezone.utc)

    if args.keep_twenty:
        raw = {k: fs.get_feature_group(f"{prefix}_twenty_{k}", 1).read().drop_duplicates(twenty.WHAT[k][1]) for k in twenty.WHAT}
    else:
        raw = {k: twenty.copy(project, fs, settings, k) for k in twenty.WHAT}
    seen = read_umami(fs, settings)

    matched = build.match(raw["people"], seen["visitors"], seen.get("bridges"))
    stages = settings["twenty"]
    made = {
        "people": build.people_table(raw["people"], matched, stages["public_url"], now),
        "links": build.links_table(matched, settings["umami"]["public_url"]),
        "touches": build.touches_table(seen["touches"], matched, sites),
        "deals": build.deals_table(raw["deals"], stages.get("won_stages", []), stages.get("lost_stages", [])),
        "traffic": build.traffic_table(seen["traffic"], seen["touches"], matched, sites),
    }
    # All five are made before the first is written, so that a fault leaves the tables of the run before.
    for table, frame in made.items():
        store.write(fs, prefix, table, frame)
    print(f"linked: {matched.groupby(['how', 'site']).size().to_dict()}, people: {matched.person_id.nunique()}", flush=True)
    print(f"visitors: {int(made['traffic'].visitors.sum())}, known: {int(made['traffic'].known.sum())}", flush=True)


if __name__ == "__main__":
    main()
