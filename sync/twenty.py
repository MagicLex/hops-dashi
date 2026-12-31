"""Copies people and deals out of Twenty through Hopsworks' ingestion, without any e-mail address.

Twenty gives at most 60 rows a page. Hopsworks' ingestion does not follow Twenty's cursor (version 5.3 drops
or refuses that setting), so each page is a run of the ingestion job that starts at the last ID of the one before.
The copies are named <prefix>_twenty_people and <prefix>_twenty_deals.
"""

import re
import tempfile
from pathlib import Path

PAGE = 60
MOST_PAGES = 5000

PEOPLE = {
    "person_id": ("string", "The ID of the person in Twenty"),
    "match_id": ("string", "The value of the match field"),
    "name": ("string", "As in Twenty"),
    "job_title": ("string", "As in Twenty"),
    "company_name": ("string", "As in Twenty"),
    "company_employees": ("bigint", "As in Twenty"),
    "email_kind": ("string", "work, free, study or none. The address is never copied"),
    "country": ("string", "Two letters"),
    "source": ("string", "How the contact came into Twenty"),
    "created_at": ("timestamp", "When the contact was made"),
}
DEALS = {
    "deal_id": ("string", "The ID of the deal in Twenty"),
    "person_id": ("string", "The contact of the deal"),
    "name": ("string", "As in Twenty"),
    "stage": ("string", "As in Twenty"),
    "amount": ("double", "In its currency"),
    "currency": ("string", "Three letters"),
    "created_at": ("timestamp", "When the deal was made"),
    "close_date": ("timestamp", "A plan while the deal is open"),
    "updated_at": ("timestamp", "The last change in Twenty"),
}
WHAT = {"people": ("people", "person_id", PEOPLE), "deals": ("opportunities", "deal_id", DEALS)}


def page_endpoint(kind, match_field, after=None):
    """One page in the order of the IDs. It takes the last known row once more, so that no page is ever empty."""
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*", match_field):
        raise ValueError(f"twenty.match_field is no field name: {match_field!r}")
    conditions = [f"{match_field}[is]:NOT_NULL"] if kind == "people" else []
    if after:
        conditions.append(f'id[gte]:"{after}"')
    query = {"limit": str(PAGE), "depth": "1", "order_by": "id[AscNullsFirst]"}
    if conditions:
        query["filter"] = ",".join(conditions)
    return {"relativeUrl": WHAT[kind][0], "queryParams": [{"name": k, "value": v} for k, v in query.items()]}


def more_to_come(before, now):
    """A full page adds 60 rows at first, and 59 when it holds the last known one."""
    return now - before >= (PAGE if before == 0 else PAGE - 1)


def upload_transform(project, folder, name, settings_line):
    source = Path(__file__).with_name("twenty_transform.py").read_text()
    filled, times = re.subn(r"^SETTINGS = .*$", lambda _: f"SETTINGS = {settings_line!r}", source, flags=re.M)
    if times != 1:
        raise RuntimeError("twenty_transform.py has no single SETTINGS line")
    files = project.get_dataset_api()
    for part in ("Resources/hops-dashi", folder):
        if not files.exists(part):
            files.mkdir(part)
    with tempfile.TemporaryDirectory() as here:
        local = Path(here) / f"{name}_transform.py"
        local.write_text(filled)
        return files.upload(str(local), folder, overwrite=True)


def target(project, fs, settings, kind):
    """The table and its ingestion job, made when they are not there."""
    from hopsworks.core import LoadingConfig, SinkJobConfiguration
    from hopsworks.core.rest_endpoint import RestEndpointConfig
    from hsfs.core.data_source import DataSource
    from hsfs.feature import Feature

    prefix, twenty = settings["prefix"], settings["twenty"]
    name = f"{prefix}_twenty_{kind}"
    script = upload_transform(
        project, f"Resources/hops-dashi/{prefix}", name, {"kind": kind, "match_field": twenty["match_field"]}
    )
    fg = fs.get_feature_group(name, 1)
    if fg is None:
        _, key, columns = WHAT[kind]
        endpoint = RestEndpointConfig(relative_url=WHAT[kind][0])
        fg = fs.create_feature_group(
            name=name, version=1, primary_key=[key], online_enabled=False, statistics_config=False,
            description=f"The {kind} of Twenty as last copied, without e-mail addresses. The sync of hops-dashi reads it.",
            features=[Feature(c, t, description=told) for c, (t, told) in columns.items()],
            data_source=DataSource(
                table=WHAT[kind][0], rest_endpoint=endpoint,
                storage_connector=fs.get_data_source(twenty["data_source"]).storage_connector,
            ),
            sink_enabled=True,
            sink_job_conf=SinkJobConfiguration(
                name=name.replace("_", "-"), transform_script_path=script, endpoint_config=endpoint,
                loading_config=LoadingConfig(loading_strategy="FULL_LOAD"),
            ),
        )
        fg.save()
    return fg, name.replace("_", "-"), script


def copy(project, fs, settings, kind):
    fg, job_name, script = target(project, fs, settings, kind)
    key = WHAT[kind][1]
    jobs = project.get_job_api()
    count, last = 0, None
    for page in range(1, MOST_PAGES + 1):
        job = jobs.get_job(job_name)
        config = job.config
        config["endpointConfig"] = page_endpoint(kind, settings["twenty"]["match_field"], last)
        config["transformScriptPath"] = script
        # The first page takes the place of the copy before, the others add to it. No deals at all is normal.
        full = {"append": True} if last else {"allowEmpty": kind == "deals", "allowEmptyColumns": True}
        config["loadingConfig"] = {"loadingStrategy": "FULL_LOAD", "fullLoadConfig": full}
        config["resourceConfig"] = {**(config.get("resourceConfig") or {}), "memory": 2048, "cores": 2.0}
        job.config = config
        job.save()
        run = job.run(await_termination=True)
        if run is None or run.final_status != "SUCCEEDED":
            raise RuntimeError(f"{job_name}: page {page} ended {run and run.final_status}, so no table was changed")
        ids = fg.select([key]).read()[key]
        before, count = count, ids.nunique()
        if not more_to_come(before, count):
            print(f"{job_name}: {count} rows in {page} pages", flush=True)
            return fg.read().drop_duplicates(key)
        last = ids.max()
    raise RuntimeError(f"{job_name}: more than {MOST_PAGES} pages")
