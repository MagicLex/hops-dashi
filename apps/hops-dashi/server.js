/*
Shows a team that runs Umami and Twenty who to contact today, what each person did on the site, and which traffic brings people.

The description above is the app's record: `/hops app` writes it from the
user's words and updates it on every edit, so the next edit starts from what
the app is now.

A Node.js Hopsworks app: one process serving a JSON API under /api and the
skeleton's static JavaScript UI, on process.env.PORT and HOST, with /health for
the readiness probe. The UI calls the API with relative URLs, so the Hopsworks
proxy mount (/hopsworks-api/pythonapp/<backing name>/<app>/) works without the
app knowing it.

The browser never talks to Trino: trino.service.consul only resolves inside
the cluster, Trino takes passwords only over HTTPS, and the password must not
reach the page. This server holds the connection and answers the UI's
getJSON("api/...") calls with fixed queries; the browser sends parameters,
never SQL. The connection comes from trino_env.py, which writes it to a file
only this user can read: with the API key in the sandbox, with the pod's login
when deployed.
*/
import { execFile, spawn } from "node:child_process";
import { open, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { Agent, request as httpsRequest } from "node:https";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { extname, join, normalize, sep } from "node:path";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { WebSocketServer } from "ws";

const run = promisify(execFile);

const STATIC = join(import.meta.dirname, "static");
const CACHE_SECONDS = 30;
const CACHE_ENTRIES = 1000; // distinct queries kept, oldest dropped first
const READS = 2; // queries of this app at once: Trino runs 4 for a whole project, its other apps, chats and dashboards included
const ANSWER_MS = 20_000; // a request that waits longer gets a 503, before a proxy cuts it; the page asks again and joins the same query
const WANTED_MS = 60_000; // a query that nobody asked for since is closed
const TRINO_MS = 30_000; // Trino answers a poll within about a second, also while the query waits or runs
const REFUSED_MS = 30_000; // the longest pause after Trino refused a query because the project's queue is full
const LOGIN_TRIES = 3; // 1 s, then 2 s between tries; the page retries on top
const SDK_TIMEOUT_MS = Number(process.env.SDK_TIMEOUT_MS) || 150_000; // an agent's chat may take its 120 s
const SDK_IN_FLIGHT = 4; // sdk.py's threads: a fifth call waits here for one of them
const SDK_WAIT_MS = 20_000; // a call waits this long in all, for a thread and for the login, which retries on its own
const LIVE_SOCKETS = Number(process.env.LIVE_SOCKETS) || 20; // pages following live groups at once; one more reads online() instead
const LIVE_KEPT_MS = 10_000; // a page that connects gets the rows of the last 10 s, which online() may not show yet
const LIVE_KEPT_ROWS = 2000; // and at most this many of them per group, so a bulk insert is not sent again to every page that joins
const LIVE_IDLE_MS = 60_000; // a group no page follows for this long stops its reader
const LIVE_BEHIND_BYTES = 1_000_000; // a page this far behind is closed and starts over
const LIVE_PING_MS = 30_000; // a page that does not answer a ping is gone

// A 503 the page retries, then shows: `what` in words for the user, the cause in the log only.
class Unavailable extends Error {}
function unavailable(what, cause) {
  if (cause) console.warn(`${what} (${cause.stack || cause})`);
  return new Unavailable(what);
}

// The login to Trino, made once and kept until Trino refuses it.
let login = null;

async function connection() {
  login ??= (async () => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        // Written by trino_env.py; the password stays out of the environment and logs.
        await run("python", [join(import.meta.dirname, "trino_env.py")]);
        const conn = JSON.parse(await readFile(process.env.TRINO_CONNECTION || "/tmp/trino.json", "utf8"));
        // The cluster CA signs Trino's certificate and is not in Node's trust store. The name on it
        // is checked unless the login file says false (a laptop, a build sandbox). A connection is
        // kept for the next poll: a new one for each would use up hundreds of ports a minute.
        const unnamed = conn.verifyHostname === false && { checkServerIdentity: () => undefined };
        return { ...conn, agent: new Agent({ ca: await readFile(conn.ca), ...unnamed, keepAlive: true, timeout: TRINO_MS }) };
      } catch (error) {
        console.warn(`Login failed, try ${attempt} of ${LOGIN_TRIES}: ${error.stderr || error.message}`);
        if (attempt === LOGIN_TRIES) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** (attempt - 1)));
      }
    }
  })().catch((error) => {
    login = null; // the next request logs in again
    throw error;
  });
  return login;
}

// One request of Trino's client protocol (https://trino.io/docs/current/develop/client-protocol.html).
function askTrino(conn, catalog, method, url, body) {
  return new Promise((resolve, reject) => {
    const headers = { "X-Trino-User": conn.user, "X-Trino-Source": "hops-app", "X-Trino-Catalog": catalog, "X-Trino-Schema": conn.schema };
    const options = { method, headers, auth: `${conn.user}:${conn.password}`, agent: conn.agent, timeout: TRINO_MS };
    const call = httpsRequest(url, options, async (response) => {
      try {
        let text = "";
        for await (const piece of response.setEncoding("utf8")) text += piece;
        if (response.statusCode === 401) login = null; // the next query logs in again
        if (response.statusCode >= 300) throw new Error(`Trino answered ${response.statusCode}: ${text.slice(0, 200)}`);
        resolve(text ? JSON.parse(text) : {});
      } catch (error) {
        reject(error);
      }
    });
    call.on("timeout", () => call.destroy(new Error(`Trino did not answer within ${TRINO_MS / 1000} s`)));
    call.on("error", reject);
    call.end(body);
  });
}

// A value bound into the SQL as a literal: numbers must be finite, text has its quotes doubled.
function literal(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`${value} is not a number`);
    return String(value);
  }
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value instanceof Date) return `TIMESTAMP '${value.toISOString().replace("T", " ").replace("Z", "")}'`;
  return `'${String(value).replaceAll("'", "''")}'`;
}

function bind(sql, params) {
  let i = 0;
  const out = sql.replace(/\?/g, () => {
    if (i >= params.length) throw new Error("more ? than values");
    return literal(params[i++]);
  });
  if (i !== params.length) throw new Error("more values than ?");
  return out;
}

const cache = new Map();
const NO_TABLE = /TABLE_NOT_FOUND|does not exist/;

/*
The queries of this app that wait or run, by catalog and text: every view and page that asks for the
same one shares it. READS of them run at once, the others wait here and not in the project's queue.
Trino holds a query's place until its last page is taken or the query is closed, for 5 minutes when
its reader has gone. So each is read to its end at once, and one that fails, that nobody wants any
more or that still runs when this server stops is closed.
*/
const queries = new Map();
const line = [];
let reading = 0;
let refusals = 0; // in a row, because the project's queue is full
let pausedUntil = 0; // no query starts before
let paused = null;

function readNext() {
  while (line.length && Date.now() - line[0].wanted > WANTED_MS) line.shift().reject(new Error("nobody waits for this query"));
  if (!line.length || reading >= READS) return;
  const pause = pausedUntil - Date.now();
  if (pause > 0) {
    clearTimeout(paused);
    paused = setTimeout(readNext, pause);
    return;
  }
  const query = line.shift();
  reading += 1;
  readAll(query).then(
    (rows) => {
      refusals = 0;
      query.resolve(rows);
    },
    (error) => {
      if (error.trino !== "QUERY_QUEUE_FULL") return query.reject(error);
      // Longer after each refusal, and never two apps of the project in step.
      refusals += 1;
      query.refused = true;
      const wait = Math.min(1000 * 2 ** refusals, REFUSED_MS) * (0.5 + Math.random() / 2);
      pausedUntil = Date.now() + wait;
      console.warn(`The project's query queue is full; the next query starts in ${Math.round(wait / 1000)} s`);
      line.unshift(query);
    },
  ).finally(() => {
    reading -= 1;
    readNext();
  });
  readNext();
}

async function readAll(query) {
  const conn = await connection();
  const rows = [];
  let columns;
  try {
    let page = await askTrino(conn, query.catalog, "POST", `${conn.server}/v1/statement`, query.text);
    for (;;) {
      query.close = page.nextUri && (() => askTrino(conn, query.catalog, "DELETE", page.nextUri));
      if (page.error) throw Object.assign(new Error(`${page.error.errorName}: ${page.error.message}`), { trino: page.error.errorName });
      columns ??= page.columns?.map((column) => column.name);
      for (const row of page.data ?? []) rows.push(Object.fromEntries(columns.map((c, j) => [c, row[j]])));
      if (!page.nextUri) return rows;
      if (Date.now() - query.wanted > WANTED_MS) throw new Error("nobody waits for this query");
      page = await askTrino(conn, query.catalog, "GET", page.nextUri);
    }
  } finally {
    await query.close?.().catch((error) => console.warn(`A query was not closed: ${error.message}`));
    query.close = null;
  }
}

/*
Rows of `sql` as objects keyed by column, each `?` bound to the next value of `params`, from a
cache of CACHE_SECONDS. A failed read is a 503 the page retries; with `missingOk`, a table not
made yet reads as no rows. A feature group is the table <name>_<version>. `catalog` follows the
table format: delta, hudi or iceberg.
*/
export async function query(sql, params = [], { catalog = "delta", missingOk = false } = {}) {
  const text = bind(sql, params);
  const key = `${catalog}\n${text}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.until > now) return hit.rows;
  let asked = queries.get(key);
  if (!asked) {
    asked = { catalog, text, wanted: now, close: null };
    asked.rows = new Promise((resolve, reject) => Object.assign(asked, { resolve, reject }));
    queries.set(key, asked);
    asked.rows.then(
      (rows) => {
        cache.set(key, { until: Date.now() + CACHE_SECONDS * 1000, rows });
        for (const [k, v] of cache) if (v.until <= Date.now()) cache.delete(k);
        while (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value);
      },
      (error) => missingOk && NO_TABLE.test(error.message) || console.warn(`A query failed: ${error.message}`), // once, however many wait for it
    ).finally(() => queries.delete(key));
    line.push(asked);
    readNext();
  }
  asked.wanted = now;
  let late;
  try {
    return await Promise.race([asked.rows, new Promise((_, reject) => (late = setTimeout(() => reject(new Error("late")), ANSWER_MS)))]);
  } catch (error) {
    if (missingOk && NO_TABLE.test(error.message)) return [];
    asked.wanted = Date.now(); // the page's next try comes after this answer
    throw unavailable(asked.refused || (refusals && line.includes(asked)) ? "Waiting for the project's queries." : "The data is not ready yet.");
  } finally {
    clearTimeout(late);
  }
}

// A stop of the pod, and each write to a file under `node --watch`, sends SIGTERM and waits for the exit.
async function closeQueries() {
  reading = Infinity; // none starts any more
  const open = [...queries.values()].filter((query) => !line.includes(query));
  for (const query of open) query.wanted = 0; // one whose first answer is still to come closes itself then
  const closed = open.map((query) => (query.close ? query.close() : query.rows));
  await Promise.race([Promise.allSettled(closed), new Promise((resolve) => setTimeout(resolve, 2000))]);
  process.exit(0);
}
process.once("SIGTERM", closeQueries);
process.once("SIGINT", closeQueries);

/*
The Hopsworks SDK, for what Trino cannot read: sdk.py, one child process started on first use and
kept. rows() reads an external feature group (a source read in place, which has no Trino table),
online() the online rows of a live group, vector() an online feature vector, predict() a deployment's
predictions, chat() an agent's reply, ownTable() and ownSql() the app's own tables.
A child that exits fails its pending calls and is started again by the next one; it exits with
this server, since its stdin closes. A call that passes SDK_TIMEOUT_MS kills the child, since the
request still holds one of its threads (a predictor that never answers would hold them all).
*/
let sdk = null;
let inFlight = 0;
const inLine = []; // the calls that wait for a thread, the first come first

function sdkProcess() {
  if (sdk) return sdk;
  const child = spawn("python", [join(import.meta.dirname, "sdk.py")], { stdio: ["pipe", "pipe", "inherit"] });
  const pending = new Map();
  let next = 0;
  let ready;
  const started = new Promise((resolve, reject) => (ready = { resolve, reject }));
  started.catch(() => {});
  const self = { child, pending, started, id: () => (next += 1) };
  createInterface({ input: child.stdout }).on("line", (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return console.warn(`sdk.py wrote a line that is not an answer: ${line.slice(0, 200)}`);
    }
    if (message.id === null) return ready.resolve();
    if (message.push) return pushed(message);
    const call = pending.get(message.id);
    if (!call) return;
    pending.delete(message.id);
    clearTimeout(call.timer);
    if ("error" in message) call.reject(new Error(message.error));
    else call.resolve(message.ok);
  });
  const fail = (error) => {
    if (sdk === self) sdk = null;
    ready.reject(error);
    for (const call of pending.values()) {
      clearTimeout(call.timer);
      call.reject(error);
    }
    pending.clear();
  };
  child.on("error", fail);
  child.stdin.on("error", () => {}); // a write after the child died: its exit fails the call
  child.on("exit", (code, signal) => {
    fail(new Error(`sdk.py exited (${signal ?? code})`));
    for (const live of lives.values()) end(live); // its readers went with it
  });
  sdk = self;
  return sdk;
}

// One page with three live groups and two reads makes five calls at its start, so the fifth waits and is not refused.
function thread(op, until) {
  if (inFlight < SDK_IN_FLIGHT) {
    inFlight += 1;
    return;
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      inLine.splice(inLine.indexOf(take), 1);
      reject(new Error(`${op}: ${SDK_IN_FLIGHT} other calls held sdk.py for ${SDK_WAIT_MS / 1000} s`));
    }, until - Date.now());
    const take = () => {
      clearTimeout(timer);
      resolve();
    };
    inLine.push(take);
  });
}

async function sdkCall(op, args, what) {
  const until = Date.now() + SDK_WAIT_MS;
  try {
    await thread(op, until);
  } catch (error) {
    throw unavailable(what, error);
  }
  const bridge = sdkProcess();
  try {
    let wait;
    await Promise.race([
      bridge.started,
      new Promise((_, reject) => (wait = setTimeout(() => reject(new Error("sdk.py is still logging in")), until - Date.now()))),
    ]).finally(() => clearTimeout(wait));
    return await new Promise((resolve, reject) => {
      const id = bridge.id();
      const timer = setTimeout(() => {
        bridge.pending.delete(id);
        reject(new Error(`${op} took more than ${SDK_TIMEOUT_MS / 1000} s; sdk.py is started again`));
        if (sdk === bridge) sdk = null; // the next call starts a new child, not this dying one
        bridge.child.kill("SIGKILL");
      }, SDK_TIMEOUT_MS);
      bridge.pending.set(id, { resolve, reject, timer });
      bridge.child.stdin.write(`${JSON.stringify({ id, op, args })}\n`);
    });
  } catch (error) {
    throw unavailable(/rows and is read in place|online rows, more than/.test(error.message) ? error.message : what, error);
  } finally {
    const next = inLine.shift();
    if (next) next(); // it takes this thread over
    else inFlight -= 1;
  }
}

/*
Rows of an external feature group, read through the Query Service and kept 10 min per group:
  rows("ga_traffic", 1, { filters: [{ column: "date", op: ">=", value: "2026-11-01" }],
    group_by: ["source"], metrics: [{ fn: "sum", column: "sessions", as: "sessions" }],
    order_by: [{ column: "sessions", descending: true }], limit: 20 })
filters take ==, !=, >, >=, <, <=, in; metrics count, sum, avg, min, max, count_distinct; at most
1000 records back. A group past 100,000 rows is refused with the reason in words.
*/
export function rows(group, version = 1, { columns, filters, group_by, metrics, order_by, limit } = {}) {
  return sdkCall("rows", { group, version, columns, filters, group_by, metrics, order_by, limit }, "The data is not ready yet.");
}

// The online rows of a live group (hops-fg references/live.md), the same parts as rows(), read at most every 2 s:
// online("stockholm_aircraft", 1, { order_by: [{ column: "seen_at", descending: true }], limit: 500 }).
export function online(group, version = 1, { columns, filters, group_by, metrics, order_by, limit } = {}) {
  return sdkCall("online", { group, version, columns, filters, group_by, metrics, order_by, limit }, "The live data is not ready yet.");
}

/*
The rows of a live group as they are written, for a page that moves (hops-fg references/live.md):
  const live = { "/api/live": ["btc_ticks", 1, ["product_id", "price", "ticked_at"]] };
The third part names the columns a follower gets, the primary key among them. Without it every
column of the group goes to every browser that follows, whatever the app's routes show: name them
for a group that holds more than its page. One path per group.
The page opens a WebSocket on that path (follow() in static/hops.js) and gets JSON text frames:
{ start, reader } once, then { rows, deletes, reader } as sdk.py's reader pushes them and { beat, reader }
every 15 s. rows are the
group's columns, a time as ISO 8601 with its offset; deletes are primary keys. A page first gets the
rows of the last LIVE_KEPT_MS, since the online store shows a write a few seconds late.
One reader per group in this process, whatever the pages; it stops LIVE_IDLE_MS after the last page
left. At most LIVE_SOCKETS pages follow at once: the next is refused (503) and reads online() until
one leaves. Hopsworks takes 100 WebSockets per instance pod for all apps, notebooks and terminals
together, so LIVE_SOCKETS times the live apps on a pod stays under that. A reader that ends closes its pages, which connect again and start over.
*/
const lives = new Map();
let following = 0;

function pushed(message) {
  const live = lives.get(`${message.group}\n${message.version}`);
  if (!live || live.reader !== message.reader) return;
  if (message.push === "end") return end(live);
  const now = Date.now();
  const beat = message.push === "beat";
  const frame = JSON.stringify(beat ? { beat: true, reader: message.reader } : { rows: message.rows, deletes: message.deletes, reader: message.reader });
  if (!beat) {
    const rows = message.rows.length + message.deletes.length;
    live.kept.push({ at: now, frame, rows });
    live.keptRows += rows;
    // The newest frame stays, whatever its size.
    while (live.kept.length > 1 && (live.keptRows > LIVE_KEPT_ROWS || live.kept[0].at < now - LIVE_KEPT_MS)) live.keptRows -= live.kept.shift().rows;
  }
  for (const socket of live.sockets) {
    if (!socket.started) continue; // it gets this frame with the kept ones, after its start
    if (socket.bufferedAmount > LIVE_BEHIND_BYTES) socket.close(1013, "behind");
    else socket.send(frame);
  }
}

function end(live) {
  live.reader = null;
  live.kept = [];
  live.keptRows = 0;
  for (const socket of live.sockets) socket.close(1012, "the reader stopped");
}

async function joinLive(socket, group, version, columns) {
  const key = `${group}\n${version}`;
  let live = lives.get(key);
  if (!live) lives.set(key, (live = { sockets: new Set(), kept: [], keptRows: 0, reader: null, starting: null, idle: null }));
  clearTimeout(live.idle);
  live.sockets.add(socket);
  socket.on("close", () => {
    live.sockets.delete(socket);
    following -= 1;
    if (live.sockets.size) return;
    // A refused unfollow (no thread free in time, the child logging in) is tried again: no reader stays on the topic with no page.
    const stop = () => {
      if (live.sockets.size || !live.reader) return;
      sdkCall("unfollow", { group, version }, "").catch(() => (live.idle = setTimeout(stop, LIVE_IDLE_MS)));
    };
    clearTimeout(live.idle);
    live.idle = setTimeout(stop, LIVE_IDLE_MS);
  });
  socket.on("error", () => {});
  if (!live.reader) {
    // The id is set before the call: the reader pushes its first rows beside its answer, in either order.
    const reader = (live.reader = randomUUID());
    const starting = (live.starting = sdkCall("follow", { group, version, reader, columns }, "The live data is not ready yet.").catch((error) => {
      if (live.reader === reader) live.reader = null; // the pages waiting on it close below, as not ready
      throw error;
    }));
    const done = () => {
      if (live.starting === starting) live.starting = null; // a later reader's start stays
    };
    starting.then(done, done);
  }
  const reader = live.reader;
  try {
    await live.starting;
  } catch {
    return socket.close(1013, "not ready");
  }
  // An end line that came before the answer has closed this socket already.
  if (socket.readyState !== socket.OPEN || live.reader !== reader) return socket.close(1013, "not ready");
  socket.started = true;
  socket.send(JSON.stringify({ start: true, reader }));
  const since = Date.now() - LIVE_KEPT_MS;
  for (const kept of live.kept) if (kept.at >= since) socket.send(kept.frame);
}

// Path -> [group, version, columns] a page may follow, e.g. { "/api/live": ["btc_ticks", 1, ["product_id", "price", "ticked_at"]] }.
const live = {};

// One row of a feature view's online features, as an object: vector("customers", { customer_id: 7 }).
export function vector(view, entry, version = 1) {
  return sdkCall("vector", { view, entry, version }, "The features are not ready yet.");
}

// A deployment's predictions: predict("fraud", [[0.4, 12, 3]]) answers what the predictor returns.
export function predict(deployment, inputs) {
  return sdkCall("predict", { deployment, inputs }, "The model is not ready yet.");
}

// An agent deployment's reply: chat("shop", question, conversationId) answers { text, conversation_id }.
export function chat(agent, text, conversationId) {
  return sdkCall("chat", { agent, text, conversation_id: conversationId ?? null }, "The assistant is not ready yet.");
}

/*
The app's own tables, for what its users write: ownTable() makes one when it is not there and answers its
full name, ownSql() runs one statement, each %s bound to the next value, and answers { rows (the first 1,000), changed, id }:
  const notes = () => ownTable("notes", "id BIGINT AUTO_INCREMENT PRIMARY KEY, note VARCHAR(500) NOT NULL");
  "/api/notes": async () => (await ownSql(`SELECT id, note FROM ${await notes()} ORDER BY id DESC LIMIT 50`)).rows,
In Hopsable the app has them once live_preview was called with tables: true (hops-app-db).
*/
export function ownTable(name, definition) {
  return sdkCall("own_table", { name, definition }, "The app's data is not ready yet.");
}
export function ownSql(text, values = []) {
  return sdkCall("own_sql", { text, values }, "The app's data is not ready yet.");
}

/*
What the app reads (docs/contract.md). dashi.config.json beside this file, or DASHI_PREFIX, says whose tables:
`dashi` for a team's own, `dashi_demo` for the example data, which is also what runs without any setting.
*/
const config = JSON.parse(await readFile(join(import.meta.dirname, "dashi.config.json"), "utf8").catch((error) => {
  if (error.code !== "ENOENT") throw error;
  return "{}";
}));
const PREFIX = process.env.DASHI_PREFIX || config.prefix || "dashi_demo";
if (!/^[a-z][a-z0-9_]*$/.test(PREFIX)) throw new Error(`${PREFIX} is not a table prefix`);
const QUIET_DAYS = Number(config.quiet?.new_within_days ?? 30);
const QUIET_KINDS = config.quiet?.email_kinds ?? ["work"];
const T = Object.fromEntries(["people", "links", "touches", "deals", "traffic", "scores", "score_runs"].map((name) => [name, `${PREFIX}_${name}_1`]));

// Times leave the server as ISO 8601 in UTC. "Now" is the moment of the last sync, never the clock.
const iso = (column) => `date_format(${column}, '%Y-%m-%dT%H:%i:%sZ')`;
const NOW = `(SELECT max(synced_at) AS now_at FROM ${T.people})`;
const PERSON = `p.person_id, p.name, p.job_title, p.company_name, p.company_employees, p.email_kind, p.country, p.source, ${iso("p.created_at")} AS created_at, p.twenty_url`;

// Contacts that were seen on day one, the 24 hours after they were made, and not since. Newest first.
function quietPeople() {
  return query(`
    WITH p AS (
      SELECT q.*, n.now_at FROM ${T.people} q CROSS JOIN ${NOW} n
      WHERE q.created_at >= date_add('day', -?, n.now_at) AND q.created_at <= date_add('day', -1, n.now_at)
        AND q.email_kind IN (${QUIET_KINDS.map(() => "?").join(", ")})
    ), v AS (
      SELECT t.person_id, t.visit_id, min(t.at) AS began, max(t.at) AS ended, min(t.site) AS site, count(*) AS n
      FROM ${T.touches} t JOIN p ON p.person_id = t.person_id GROUP BY 1, 2
    ), visits AS (
      SELECT person_id, count(*) AS visits, array_agg(ARRAY[${iso("began")}, ${iso("ended")}, site, CAST(n AS varchar)] ORDER BY began) AS visit_list
      FROM v GROUP BY 1
    ), s AS (
      SELECT t.person_id, max(t.at) AS last_at, count_if(t.at >= p.created_at) AS day_one_steps,
        max_by(t.name, t.at) FILTER (WHERE t.kind = 'event') AS last_event, min_by(t.source, t.at) AS came_from
      FROM ${T.touches} t JOIN p ON p.person_id = t.person_id GROUP BY 1
    ), d AS (
      SELECT person_id, sum(amount) AS open_amount, min(currency) AS currency, count(*) AS open_deals
      FROM ${T.deals} WHERE won IS NULL GROUP BY 1
    )
    SELECT ${PERSON}, ${iso("s.last_at")} AS last_seen, date_diff('day', s.last_at, p.now_at) AS quiet_days,
      s.day_one_steps, s.last_event, s.came_from, visits.visits, visits.visit_list, d.open_amount, d.currency, d.open_deals
    FROM p JOIN s ON s.person_id = p.person_id JOIN visits ON visits.person_id = p.person_id
      LEFT JOIN d ON d.person_id = p.person_id
    WHERE s.day_one_steps > 0 AND s.last_at < date_add('day', 1, p.created_at)
    ORDER BY p.created_at DESC LIMIT 500`, [QUIET_DAYS, ...QUIET_KINDS]);
}

// The same count for this window and for the one before it, each as it stood on its last day.
function quietCounts() {
  return query(`
    WITH ends AS (
      SELECT 'now' AS span, now_at AS until FROM ${NOW} UNION ALL SELECT 'before', date_add('day', -?, now_at) FROM ${NOW}
    ), p AS (
      SELECT e.span, e.until, q.person_id, q.created_at FROM ${T.people} q JOIN ends e
        ON q.created_at >= date_add('day', -?, e.until) AND q.created_at <= date_add('day', -1, e.until)
      WHERE q.email_kind IN (${QUIET_KINDS.map(() => "?").join(", ")})
    ), s AS (
      SELECT p.span, p.person_id, p.created_at, max(t.at) AS last_at, count_if(t.at >= p.created_at) AS steps
      FROM p LEFT JOIN ${T.touches} t ON t.person_id = p.person_id AND t.at <= p.until GROUP BY 1, 2, 3
    )
    SELECT span, count(*) AS contacts, count_if(steps > 0) AS seen,
      count_if(steps > 0 AND last_at < date_add('day', 1, created_at)) AS quiet FROM s GROUP BY 1`, [QUIET_DAYS, QUIET_DAYS, ...QUIET_KINDS]);
}

// One person with everything known, by Twenty's ID, by the ID that Umami holds or by Umami's session.
async function personRecord(p) {
  const [person] = await query(`
    SELECT ${PERSON}, p.match_id FROM ${T.people} p
    WHERE p.person_id = ? OR p.match_id = ? OR p.person_id IN (SELECT person_id FROM ${T.links} WHERE session_id = ?) LIMIT 1`,
  [p.get("person") || null, p.get("umami") || null, p.get("session") || null]);
  if (!person) return { person: null };
  const [scores, links, touches, deals, colleagues] = await Promise.all([
    personScores(person.person_id),
    query(`SELECT session_id, site, how, ${iso("first_seen")} AS first_seen, ${iso("last_seen")} AS last_seen, umami_url FROM ${T.links} WHERE person_id = ? ORDER BY last_seen DESC LIMIT 20`, [person.person_id]),
    query(`SELECT visit_id, ${iso("t.at")} AS at, t.site, t.kind, t.name, t.path, t.source FROM ${T.touches} t WHERE t.person_id = ? ORDER BY t.at DESC LIMIT 200`, [person.person_id]),
    query(`SELECT deal_id, name, stage, amount, currency, ${iso("created_at")} AS created_at, ${iso("closed_at")} AS closed_at, won FROM ${T.deals} WHERE person_id = ? ORDER BY created_at DESC LIMIT 20`, [person.person_id]),
    person.company_name ? query(`SELECT p.person_id, p.name, p.job_title FROM ${T.people} p WHERE p.company_name = ? AND p.person_id <> ? ORDER BY p.created_at DESC LIMIT 10`, [person.company_name, person.person_id]) : [],
  ]);
  return { person, scores, links, touches, deals, colleagues };
}

// Everybody with their visits of the last 30 days beside the 30 before, a page at a time. The page sends words out of these lists, never SQL.
const PEOPLE_PAGE = 100;
const PEOPLE_SEEN = { recent: "a.visits_now > 0", away: "a.last_at IS NOT NULL AND a.visits_now = 0", never: "a.last_at IS NULL" };
const PEOPLE_DEALS = { open: "a.open_deals > 0", won: "a.won_deals > 0", none: "a.open_deals = 0 AND a.won_deals = 0" };
const PEOPLE_ORDER = { active: "a.visits_now DESC, a.last_at DESC NULLS LAST", seen: "a.last_at DESC NULLS LAST", newest: "a.created_at DESC", deal: "a.open_amount DESC NULLS LAST, a.last_at DESC NULLS LAST" };
const PEOPLE_ALL = `
  WITH s AS (
    SELECT t.person_id, max(t.at) AS last_at, min_by(t.source, t.at) AS came_from, count(DISTINCT t.visit_id) AS visits,
      count(DISTINCT t.visit_id) FILTER (WHERE t.at >= date_add('day', -30, n.now_at)) AS visits_now,
      count(DISTINCT t.visit_id) FILTER (WHERE t.at >= date_add('day', -60, n.now_at) AND t.at < date_add('day', -30, n.now_at)) AS visits_before
    FROM ${T.touches} t CROSS JOIN ${NOW} n GROUP BY 1
  ), d AS (
    SELECT person_id, sum(amount) FILTER (WHERE won IS NULL) AS open_amount, min(currency) AS currency, count_if(won IS NULL) AS open_deals, count_if(won) AS won_deals
    FROM ${T.deals} GROUP BY 1
  ), a AS (
    SELECT q.*, s.last_at, s.came_from, coalesce(s.visits, 0) AS visits, coalesce(s.visits_now, 0) AS visits_now, coalesce(s.visits_before, 0) AS visits_before,
      d.open_amount, d.currency, coalesce(d.open_deals, 0) AS open_deals, coalesce(d.won_deals, 0) AS won_deals
    FROM ${T.people} q LEFT JOIN s ON s.person_id = q.person_id LEFT JOIN d ON d.person_id = q.person_id
  )`;

function peopleList(p, limit = PEOPLE_PAGE) {
  const where = ["TRUE"];
  const values = [];
  const words = (p.get("q") ?? "").trim().toLowerCase().slice(0, 100);
  if (words) {
    where.push("(strpos(lower(coalesce(a.name, '')), ?) > 0 OR strpos(lower(coalesce(a.company_name, '')), ?) > 0 OR a.person_id = ? OR a.match_id = ?)");
    values.push(words, words, words, words);
  }
  if (Object.hasOwn(KIND_WORDS, p.get("kind"))) {
    where.push("a.email_kind = ?");
    values.push(p.get("kind"));
  }
  if (Object.hasOwn(PEOPLE_SEEN, p.get("seen"))) where.push(PEOPLE_SEEN[p.get("seen")]);
  if (Object.hasOwn(PEOPLE_DEALS, p.get("deals"))) where.push(PEOPLE_DEALS[p.get("deals")]);
  const order = Object.hasOwn(PEOPLE_ORDER, p.get("order")) ? PEOPLE_ORDER[p.get("order")] : PEOPLE_ORDER.active;
  const page = Math.min(Math.max(Math.trunc(Number(p.get("page")) || 0), 0), 10_000);
  return query(`${PEOPLE_ALL}
    SELECT a.person_id, a.name, a.job_title, a.company_name, a.company_employees, a.email_kind, a.country, ${iso("a.created_at")} AS created_at, ${iso("a.last_at")} AS last_seen,
      a.came_from, a.visits, a.visits_now, a.visits_before, a.open_amount, a.currency, a.open_deals, a.won_deals, count(*) OVER () AS total
    FROM a WHERE ${where.join(" AND ")} ORDER BY ${order}, a.person_id OFFSET ? LIMIT ?`, [...values, page * limit, limit]);
}
const KIND_WORDS = { work: 1, free: 1, study: 1, none: 1 };

// Where visitors come from: each source with the last `days` beside as many before, and its weeks for the drawing. A person's deals count for the source of their first visit.
const TRAFFIC_WEEKS = 26;
const TRAFFIC = `t AS (
    SELECT r.site, r.source, r.visitors, r.known, date_diff('day', CAST(r.day AS date), CAST(n.now_at AS date)) AS ago FROM ${T.traffic} r CROSS JOIN ${NOW} n
  )`;
const FIRST_SOURCE = `f AS (SELECT person_id, min_by(source, at) AS source, min(at) AS first_at FROM ${T.touches} GROUP BY 1)`;

async function trafficBySource(p) {
  const days = p.get("days") === "90" ? 90 : 30;
  const sites = await query(`WITH ${TRAFFIC} SELECT site, sum(visitors) AS visitors, max(ago) AS oldest FROM t GROUP BY 1 ORDER BY 2 DESC LIMIT 50`);
  const site = sites.find((it) => it.site === p.get("site")) ?? sites[0];
  if (!site) return { sites: [], site: null, days, rows: [], weeks: [], compared: false };
  const [rows, weeks, [{ now }]] = await Promise.all([
    query(`WITH ${TRAFFIC}, ${FIRST_SOURCE}, v AS (
        SELECT source, sum(IF(ago < ?, visitors, 0)) AS visitors, sum(IF(ago < ?, known, 0)) AS known, sum(IF(ago >= ?, visitors, 0)) AS visitors_before, sum(IF(ago >= ?, known, 0)) AS known_before
        FROM t WHERE site = ? AND ago BETWEEN 0 AND ? GROUP BY 1
      ), w AS (
        SELECT f.source, count(*) AS won_deals, sum(d.amount) AS won_amount, min(d.currency) AS currency
        FROM ${T.deals} d JOIN f ON f.person_id = d.person_id CROSS JOIN ${NOW} n WHERE d.won AND d.closed_at >= date_add('day', -?, n.now_at) GROUP BY 1
      )
      SELECT v.*, coalesce(w.won_deals, 0) AS won_deals, w.won_amount, w.currency FROM v LEFT JOIN w ON w.source = v.source ORDER BY v.visitors DESC, v.source LIMIT 200`,
    [days, days, days, days, site.site, days * 2 - 1, days]),
    query(`WITH ${TRAFFIC} SELECT source, ago / 7 AS week, sum(visitors) AS visitors, sum(known) AS known FROM t WHERE site = ? AND ago BETWEEN 0 AND ? GROUP BY 1, 2`, [site.site, TRAFFIC_WEEKS * 7 - 1]),
    synced(),
  ]);
  return { now, sites: sites.map((it) => it.site), site: site.site, days, compared: site.oldest >= days * 2 - 1, rows, weeks, week_count: Math.min(TRAFFIC_WEEKS, Math.floor(site.oldest / 7) + 1) };
}

// The newest people whose first visit came from one source.
function sourcePeople(p) {
  return query(`WITH ${FIRST_SOURCE} SELECT p.person_id, p.name, p.company_name, ${iso("f.first_at")} AS first_seen, count(*) OVER () AS total
    FROM f JOIN ${T.people} p ON p.person_id = f.person_id WHERE f.source = ? ORDER BY f.first_at DESC LIMIT 10`, [p.get("source") ?? ""]);
}

// Every scoring run, and the people that the newest one scored. No run yet reads as none.
const RUN = `r.run_id, r.recipe, r.model_name, r.model_version, ${iso("r.scored_at")} AS scored_at, r.state, r.train_rows, r.train_positive, r.test_rows, r.test_positive, r.auc, r.auc_low, r.auc_high, r.top_rows, r.top_hits, r.baseline_name, r.baseline_hits, r.note`;

// Newest first. The recipes of one run share its time: the one with a score stands before the one with too few cases.
const scoreRuns = () => query(`SELECT ${RUN} FROM ${T.score_runs} r ORDER BY r.scored_at DESC, CASE r.state WHEN 'live' THEN 0 WHEN 'trial' THEN 1 ELSE 2 END, r.run_id LIMIT 100`, [], { missingOk: true });

async function scoredRun() {
  const [run] = await scoreRuns();
  return run && run.state !== "too_few" ? run : null;
}

// The same rows with the score of each person who has one, null for the others.
async function withScores(rows, run) {
  if (!run || !rows.length) return rows;
  const found = await query(`SELECT person_id, score FROM ${T.scores} WHERE recipe = ? AND person_id IN (${rows.map(() => "?").join(", ")})`, [run.recipe, ...rows.map((row) => row.person_id)], { missingOk: true });
  const scores = new Map(found.map((it) => [it.person_id, it.score]));
  return rows.map((row) => ({ ...row, score: scores.get(row.person_id) ?? null }));
}

// The first rule of the daily list (docs/contract.md): open deals by score times amount, only while deal_won is live.
function likelyDeals(run) {
  if (run?.recipe !== "deal_won" || run.state !== "live") return [];
  return query(`
    SELECT d.deal_id, d.name AS deal, d.stage, d.amount, d.currency, p.person_id, p.name, p.company_name, s.score, s.score * d.amount AS worth, count(*) OVER () AS total
    FROM (SELECT *, row_number() OVER (PARTITION BY person_id ORDER BY created_at DESC, deal_id DESC) AS nth FROM ${T.deals} WHERE won IS NULL) d
      JOIN ${T.people} p ON p.person_id = d.person_id JOIN ${T.scores} s ON s.person_id = d.person_id AND s.recipe = 'deal_won'
    WHERE d.nth = 1 AND d.amount IS NOT NULL -- a person's score is that of the newest open deal
    ORDER BY worth DESC, d.deal_id LIMIT 20`, [], { missingOk: true });
}

async function scoreBoard() {
  const runs = await scoreRuns();
  const people = runs.length && runs[0].state !== "too_few" ? await query(`
    SELECT s.person_id, p.name, p.company_name, p.job_title, p.email_kind, ${iso("p.created_at")} AS created_at, s.score, s.reasons, count(*) OVER () AS total
    FROM ${T.scores} s JOIN ${T.people} p ON p.person_id = s.person_id WHERE s.recipe = ? ORDER BY s.score DESC, s.person_id LIMIT 100`, [runs[0].recipe], { missingOk: true }) : [];
  return { runs, people };
}

function personScores(person) {
  return query(`SELECT s.score, s.reasons, ${RUN} FROM ${T.scores} s JOIN ${T.score_runs} r ON r.run_id = s.run_id WHERE s.person_id = ? ORDER BY r.scored_at DESC LIMIT 5`, [person], { missingOk: true });
}

// What a person of the team marked: every mark stays, and the newest one of a contact counts.
const LATER_DAYS = 3;
const marksTable = () => ownTable("contact_marks", "id BIGINT AUTO_INCREMENT PRIMARY KEY, prefix VARCHAR(40) NOT NULL, person_id VARCHAR(64) NOT NULL, state VARCHAR(8) NOT NULL, back_on DATE NULL, marked_by VARCHAR(80) NOT NULL, marked_at DATETIME NOT NULL, KEY by_person (prefix, person_id)");

// A refusal in words for the page.
function refusal(status, detail) {
  return Object.assign(new Error(detail), { status });
}

async function bodyOf(request) {
  let text = "";
  for await (const piece of request.setEncoding("utf8")) {
    text += piece;
    if (text.length > 10_000) throw refusal(413, "That is too long.");
  }
  try {
    return JSON.parse(text) ?? {};
  } catch {
    throw refusal(400, "That is not JSON.");
  }
}

const synced = () => query(`SELECT ${iso("max(synced_at)")} AS now, count(*) AS people FROM ${T.people}`);

async function contactMarks(p, request) {
  if (request.method === "POST") {
    const { person_id: person, state, by } = await bodyOf(request);
    if (typeof person !== "string" || !/^[\w-]{1,64}$/.test(person)) throw refusal(400, "Which contact?");
    if (!["done", "later", "open"].includes(state)) throw refusal(400, "A mark is done, later or open.");
    const [{ now }] = await synced();
    const back = state === "later" ? new Date(Date.parse(now) + LATER_DAYS * 864e5).toISOString().slice(0, 10) : null;
    await ownSql(`INSERT INTO ${await marksTable()} (prefix, person_id, state, back_on, marked_by, marked_at) VALUES (%s, %s, %s, %s, %s, UTC_TIMESTAMP())`,
      [PREFIX, person, state, back, String(by ?? "").trim().slice(0, 80)]);
  }
  const table = await marksTable();
  const { rows } = await ownSql(`
    SELECT m.person_id, m.state, DATE_FORMAT(m.back_on, '%%Y-%%m-%%d') AS back_on, m.marked_by, DATE_FORMAT(m.marked_at, '%%Y-%%m-%%dT%%H:%%i:%%sZ') AS marked_at
    FROM ${table} m JOIN (SELECT MAX(id) AS id FROM ${table} WHERE prefix = %s GROUP BY person_id) n ON n.id = m.id
    WHERE m.state <> 'open' ORDER BY m.id DESC LIMIT 1000`, [PREFIX]);
  return { marks: rows, later_days: LATER_DAYS };
}

// The scores for the add-ons (docs/contract.md, For the plug-ins): closed with 404 until the project has a token, 401 for a wrong one.
const PLUGIN_PAGE = 500;
const TOKEN_KEPT_MS = 60_000;
let pluginToken = { until: 0, value: null };
const digest = (text) => createHash("sha256").update(text).digest();

async function pluginScores(p, request) {
  if (pluginToken.until < Date.now()) pluginToken = { until: Date.now() + TOKEN_KEPT_MS, value: await sdkCall("plugin_token", {}, "The scores are not ready yet.") };
  if (!pluginToken.value) throw refusal(404, "Not found.");
  const sent = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1] ?? "";
  if (!timingSafeEqual(digest(sent), digest(pluginToken.value))) throw refusal(401, "Wrong token.");
  const since = new Date(p.get("since") || 0);
  if (Number.isNaN(since.getTime())) throw refusal(400, "since is not a time.");
  const where = ["s.scored_at > ?"];
  const values = [since];
  if (p.get("after")) {
    const [at, person, recipe] = Buffer.from(p.get("after"), "base64url").toString().split("|");
    if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d{1,6})?$/.test(at) || !recipe) throw refusal(400, "after is not from this route.");
    where.push("(s.scored_at > CAST(? AS timestamp(6)) OR (s.scored_at = CAST(? AS timestamp(6)) AND (s.person_id > ? OR (s.person_id = ? AND s.recipe > ?))))");
    values.push(at, at, person, person, recipe);
  }
  const found = await query(`
    WITH l AS (SELECT person_id, max(at) AS last_at FROM ${T.touches} GROUP BY 1)
    SELECT s.person_id, s.recipe, r.state, s.score, s.reasons, ${iso("l.last_at")} AS last_seen, ${iso("s.scored_at")} AS scored_at, CAST(CAST(s.scored_at AS timestamp(6)) AS varchar) AS at
    FROM ${T.scores} s JOIN ${T.score_runs} r ON r.run_id = s.run_id LEFT JOIN l ON l.person_id = s.person_id
    WHERE ${where.join(" AND ")} ORDER BY s.scored_at, s.person_id, s.recipe LIMIT ?`, [...values, PLUGIN_PAGE + 1], { missingOk: true });
  const page = found.slice(0, PLUGIN_PAGE);
  const last = page.at(-1);
  return {
    rows: page.map(({ at, reasons, ...row }) => ({ ...row, reasons: JSON.parse(reasons || "[]"), path: `/?person=${encodeURIComponent(row.person_id)}` })),
    next: found.length > PLUGIN_PAGE ? Buffer.from([last.at, last.person_id, last.recipe].join("|")).toString("base64url") : null,
  };
}

// The app's JSON API: path -> async (params) => body.
const routes = {
  "/api/about": async () => {
    const [row] = await synced();
    return { ...row, example: PREFIX === "dashi_demo" };
  },
  "/api/today": async () => {
    const [rows, counts, [{ now }], run] = await Promise.all([quietPeople(), quietCounts(), synced(), scoredRun()]);
    const [scored, deals] = await Promise.all([withScores(rows, run), likelyDeals(run)]);
    return { now, rows: scored, counts, days: QUIET_DAYS, kinds: QUIET_KINDS, run, deals };
  },
  "/api/person": personRecord,
  "/api/marks": contactMarks,
  "/api/people": async (p) => {
    const [rows, run] = await Promise.all([peopleList(p), scoredRun()]);
    return { rows: await withScores(rows, run), run, page_size: PEOPLE_PAGE };
  },
  "/api/people/counts": async () => (await query(`${PEOPLE_ALL} SELECT count(*) AS people, count_if(visits_now > 0) AS seen_now, count_if(visits_before > 0) AS seen_before, count_if(last_at IS NULL) AS never_seen FROM a`))[0],
  "/api/traffic": trafficBySource,
  "/api/score": scoreBoard,
  "/api/plugin/scores": pluginScores,
  "/api/source": sourcePeople,
  "/api/find": (p) => ((p.get("q") ?? "").trim() ? peopleList(p, 8) : []),
};

// Browsers refuse a module script or WebAssembly served under another type (pdf.js, MediaPipe).
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".map": "application/json", ".json": "application/json",
  ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mp3": "audio/mpeg", ".wav": "audio/wav",
  ".csv": "text/csv; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8",
  ".pdf": "application/pdf",
};

function send(response, status, type, body, headers = {}) {
  response.writeHead(status, { "Content-Type": type, ...headers });
  response.end(body);
}

/*
A file goes out in pieces of 64 KB, each read once the visitor has taken the one before: ten slow
visitors of a large model hold ten pieces, never ten models. The browser keeps a file and asks by
its ETag whether it is still the same, so one written again under its old name is loaded anew. The
ETag is the hash of the content, since a pod that starts again gets every file with a new time. It is
worked out at the first request for a file, 125 MB in under a second, and again when the file changes.
*/
const marks = new Map(); // path -> the size and time of a file and its ETag, a promise while it is worked out

function markOf(file, path, { size, ctimeMs }) {
  const kept = marks.get(path);
  if (kept?.size === size && kept.ctimeMs === ctimeMs) return kept.mark;
  const mark = (async () => {
    const hash = createHash("sha256");
    for await (const piece of file.createReadStream({ start: 0, autoClose: false })) hash.update(piece);
    return `"${hash.digest("base64url")}"`;
  })();
  const made = { size, ctimeMs, mark };
  marks.set(path, made);
  mark.catch(() => marks.get(path) === made && marks.delete(path));
  return mark;
}

async function sendFile(request, response, path) {
  const file = await open(path);
  try {
    const found = await file.stat();
    if (!found.isFile()) return send(response, 404, "text/plain", "not found");
    const headers = { "Cache-Control": "private, no-cache", ETag: await markOf(file, path, found) };
    if (request.headers["if-none-match"]?.includes(headers.ETag)) return response.writeHead(304, headers).end();
    response.writeHead(200, { ...headers, "Content-Type": TYPES[extname(path).toLowerCase()] ?? "application/octet-stream", "Content-Length": found.size });
    if (request.method === "HEAD" || !found.size) return response.end();
    const pieces = file.createReadStream({ start: 0, end: found.size - 1, autoClose: false });
    await pipeline(pieces, response, { end: false });
    if (pieces.bytesRead === found.size) response.end();
    else response.destroy(); // cut while it was sent: the browser would wait for the rest
  } catch (error) {
    if (!response.headersSent) throw error;
    response.destroy(); // the visitor left, or the file could not be read to its end
  } finally {
    await file.close();
  }
}

const server = createServer(async (request, response) => {
  let url;
  try {
    url = new URL(request.url, "http://app");
  } catch {
    return send(response, 404, "text/plain", "not found"); // a target that is no path, such as //
  }
  try {
    if (url.pathname === "/health") return send(response, 200, "application/json", '{"status":"ok"}');
    const route = routes[url.pathname];
    if (route) return send(response, 200, "application/json", JSON.stringify(await route(url.searchParams, request)));
    if (url.pathname.startsWith("/api/")) return send(response, 404, "application/json", '{"detail":"Not found."}');
    // The page, and static/ with its folders (vendor/); nothing outside static/.
    let file;
    try {
      file = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.replace(/^\/static\//, ""));
    } catch {
      return send(response, 404, "text/plain", "not found"); // a malformed % escape
    }
    const path = normalize(join(STATIC, file));
    if (!path.startsWith(STATIC + sep)) return send(response, 404, "text/plain", "not found");
    return await sendFile(request, response, path);
  } catch (error) {
    if (error instanceof Unavailable) {
      return send(response, 503, "application/json", JSON.stringify({ detail: error.message }), { "Retry-After": "3" });
    }
    if (error.status) return send(response, error.status, "application/json", JSON.stringify({ detail: error.message }));
    if (error.code === "ENOENT" || error.code === "EISDIR") return send(response, 404, "text/plain", "not found");
    console.error(error);
    return send(response, 500, "application/json", '{"detail":"Something went wrong."}');
  }
});

// No frame is read from a page: 1 KB is room for its pongs and its close.
const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
const pings = setInterval(() => {
  for (const socket of sockets.clients) {
    if (socket.alive === false) socket.terminate();
    else {
      socket.alive = false;
      socket.ping();
    }
  }
}, LIVE_PING_MS);
sockets.on("close", () => clearInterval(pings));

server.on("upgrade", (request, socket, head) => {
  // Node leaves an upgraded socket with no error listener: a client that resets after asking would end the process.
  socket.on("error", () => socket.destroy());
  const refuse = (status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  let followed;
  try {
    followed = live[new URL(request.url, "http://app").pathname];
  } catch {} // a target that is no path, such as //
  if (!followed) return refuse("404 Not Found");
  if (following >= LIVE_SOCKETS) return refuse("503 Service Unavailable");
  sockets.handleUpgrade(request, socket, head, (page) => {
    following += 1;
    page.alive = true;
    page.on("pong", () => (page.alive = true));
    joinLive(page, followed[0], followed[1] ?? 1, followed[2]);
  });
});

server.listen(Number(process.env.PORT || 8080), process.env.HOST || "0.0.0.0", function () {
  console.log(`Listening on ${this.address().port}`);
  // Log in while the page loads, so its first data request does not wait for it. An app with no
  // route shows no data and never logs in.
  if (Object.keys(routes).length) connection().catch(() => {});
});
