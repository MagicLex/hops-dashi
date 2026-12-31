// The skeleton's data loading, never edited: an edit of the app copies the skeleton's current
// file over it. A route answers 502, 503 or 504 while the app logs in or a model deployment
// starts, and nothing answers while the app or the network is away. getJSON then asks until it has
// an answer, so the page fills by itself. One line at the foot of the window says so: "Starting…",
// and after LATE seconds since when. No page writes that line itself. Where the app's other routes
// answer, the fault is this route's own: after WAITS the caller gets an error and goes on with the
// rest of its page, and load() draws the view again once the route answers.

const WAITS = [1, 2, 3, 5, 8, 13]; // seconds between two asks, then 30, and up to LONGEST the longer it lasts
const LONGEST = 240; // five minutes at most, once it is spread
const LATE = 10; // seconds without an answer until the line says since when
const NOT_READY = new Set([502, 503, 504]);
const ASKERS = 20; // calls that wait for one path at most: a page that polls would draw them all at once
const refused = new Map(); // per path that is asked again: see read()
const heard = new Map(); // per api/ path: `at`, its last answer, and `ok`, whether nothing refused it since
const pauses = new Set(); // what ends each pause at once
let line = null;
let clock = null;
// Per target of load(): `newest`, its newest load; `shown`, the number of the load that filled it
// last, and `asked`, what that one asked; `ends`, what ends each load that a later one overtook.
const views = new WeakMap();
let asker = null; // the load whose render runs now: the calls it makes belong to it
const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

const NO_WORDS = "Could not load this. Try again.";

async function failure(response) {
  const body = response ? await response.json().catch(() => ({})) : {};
  // A 4xx or a 503 carries the app's own words; anything else is a fault for the log.
  const words = typeof body.detail === "string" && (response.status < 500 || response.status === 503);
  const error = new Error(words ? body.detail : response ? NO_WORDS : "No connection to the app.");
  // Still starting after the retries is a wait, not a fault: shown muted, never in red.
  error.waiting = !response || NOT_READY.has(response.status);
  return error;
}

// A call of a load that a later one overtook never settles: its answer would put old rows over new
// ones, and an error of its own would let a render's catch do the same.
function send(how, path, init) {
  const mine = asker;
  if (mine) mine.asked += `${path}\n${init.body ?? ""}\n`;
  return new Promise((resolve, reject) => {
    const unlessLate = (settle) => (value) => { if (!mine || mine.view.shown <= mine.number) settle(value); };
    how(path, init, mine).then(unlessLate(resolve), unlessLate(reject));
  });
}

// The one line of the page that says what it waits for. The read that waits longest speaks.
function notice() {
  clearTimeout(clock);
  const [first] = [...refused.values()].sort((a, b) => a.since - b.since);
  if (!first) {
    line?.remove();
    line = null;
    return;
  }
  const left = first.since + LATE * 1000 - Date.now();
  if (left > 0) clock = setTimeout(notice, left);
  if (!line) {
    line = make("p");
    line.id = "hops-wait";
    line.setAttribute("role", "status");
    const now = make("button", "", "Try now");
    now.type = "button";
    now.addEventListener("click", askNow);
    line.append(make("span"), make("span"), now);
    document.body.append(line);
  }
  const loud = left <= 0;
  const [dot, words, now] = line.children;
  // Its look stands here, since an app keeps the app.css it was made with. It lies above all that a page lays over itself.
  line.style.cssText = `position:fixed;z-index:2147483647;left:50%;bottom:12px;transform:translateX(-50%);box-sizing:border-box;width:max-content;max-width:calc(100vw - 24px);margin:0;padding:6px 12px;border-radius:10px;font-size:0.85rem;line-height:1.5;text-align:center;pointer-events:none;${loud ? "background:var(--text,#252525);color:var(--bg,#fff)" : "background:var(--tint,#f7f7f7);color:var(--muted,#737373)"}`;
  dot.style.cssText = "display:inline-block;width:7px;height:7px;margin-right:8px;border-radius:50%;background:currentColor";
  now.style.cssText = `display:${loud ? "inline" : "none"};pointer-events:auto;margin:0 0 0 8px;padding:0;border:0;background:none;color:inherit;font:inherit;font-weight:600;text-decoration:underline;cursor:pointer`;
  if (!dot.getAnimations().length && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    dot.animate([{ opacity: 1 }, { opacity: 0.2 }, { opacity: 1 }], { duration: 1600, iterations: Infinity });
  }
  const text = loud ? `${first.words ?? (first.error ? "Part of the data cannot be reached." : "The data cannot be reached.")} Trying again since ${clockTime(first.since)}.` : "Starting…";
  if (words.textContent !== text) words.textContent = text;
}

// The hour on the viewer's clock, with the day once it is another one.
function clockTime(at) {
  const day = new Date(at).toDateString() === new Date().toDateString() ? {} : { weekday: "short" };
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", ...day });
}

// Waits so long, or until askNow() or the browser's return to its network. A hidden page waits until it is shown.
function pause(seconds) {
  return new Promise((resolve) => {
    let due = false;
    const go = (event) => {
      if (event?.type !== "visibilitychange") due = true;
      if (!due || document.visibilityState === "hidden") return;
      clearTimeout(timer);
      pauses.delete(go);
      removeEventListener("online", go);
      document.removeEventListener("visibilitychange", go);
      resolve();
    };
    const timer = setTimeout(go, seconds * 1000);
    pauses.add(go);
    addEventListener("online", go);
    document.addEventListener("visibilitychange", go);
  });
}

function askNow() {
  for (const call of refused.values()) call.error = null;
  for (const go of [...pauses]) go();
}

const reach = (path, init) => fetch(path, init).catch(() => null);

// One ask of a path: its response, or null for a refusal that may end by itself.
async function once(path, init, call) {
  const response = await reach(path, init);
  const ok = Boolean(response) && !NOT_READY.has(response.status);
  if (/(^|\/)api\//.test(path)) {
    const at = ok ? Date.now() : heard.get(path)?.at;
    heard.delete(path); // the newest stands last, and the oldest of many goes
    heard.set(path, { at, ok });
    if (heard.size > 200) heard.delete(heard.keys().next().value);
  }
  if (!ok && call) call.last = response;
  return ok ? response : null;
}

// Whether the app is there and refuses this path alone: another route stands answered, and it answered
// since this one was refused, or this one never did. Files under static/ say nothing of the data.
const alone = (path, since) => [...heard].some(([other, { at, ok }]) => other !== path && ok && (at >= since || !heard.get(path)?.at));
const overtaken = (load) => load && load.view.newest !== load;

// One loop asks for a refused path, whoever wants it: `since`, `words` (the app's own), `askers`, who
// wait for the answer, `views`, the loads that got `error` and are drawn again once there is one.
async function read(path, init, mine) {
  if (!refused.has(path)) {
    const first = { last: null };
    const response = await once(path, init, first);
    if (response) return answer(response);
    if (!refused.has(path)) {
      refused.set(path, { since: Date.now(), words: null, askers: [], views: new Set(), error: null });
      ask(path, init, refused.get(path), first.last);
    }
  }
  const call = refused.get(path);
  if (call.error) {
    for (const load of call.views) if (overtaken(load)) call.views.delete(load);
    if (mine) call.views.add(mine);
    throw call.error;
  }
  return new Promise((resolve, reject) => {
    call.askers.push({ mine, resolve, reject });
    if (call.askers.length <= ASKERS) return;
    // One that a newer load overtook goes first, and it never settles; else this one is too many.
    const late = call.askers.findIndex((a) => overtaken(a.mine));
    const [out] = call.askers.splice(late < 0 ? call.askers.length - 1 : late, 1);
    if (late < 0) failure(null).then(out.reject);
  });
}

async function answer(response) {
  if (response.ok) return response.json();
  throw await failure(response);
}

async function ask(path, init, call, response) {
  for (let attempt = 0; ; attempt += 1) {
    const error = await failure(response);
    call.words = response?.status === 503 && error.message !== NO_WORDS ? error.message : null;
    if (attempt >= WAITS.length && alone(path, call.since)) {
      call.error = error;
      for (const { mine, reject } of call.askers.splice(0)) {
        if (mine) call.views.add(mine);
        reject(error);
      }
    }
    notice();
    // Pages that lost the app together do not come back together, and one left open asks ever less.
    const waited = (Date.now() - call.since) / 1000;
    const wait = Math.min(LONGEST, Math.max(WAITS[attempt] ?? Math.max(30, waited / 4), Number(response?.headers.get("Retry-After")) || 0));
    await pause(wait * (0.8 + 0.4 * Math.random()));
    if (![...call.askers.map((a) => a.mine), ...call.views].some((load) => !overtaken(load))) break;
    const got = await once(path, init, call);
    if (got) {
      refused.delete(path);
      answer(got).then((value) => call.askers.forEach((a) => a.resolve(value)), (e) => call.askers.forEach((a) => a.reject(e)));
      for (const view of call.views) if (!overtaken(view)) load(view.target, view.render, view.lines);
      break;
    }
    response = call.last;
  }
  if (refused.get(path) === call) refused.delete(path);
  notice();
}

async function write(path, init) {
  const response = await reach(path, init);
  if (response?.ok) return response.json();
  throw await failure(response);
}

export function getJSON(path) {
  return send(read, path, { headers: { Accept: "application/json" } });
}

// A write is sent once: a retry could save it twice.
export function postJSON(path, body) {
  return send(write, path, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// Follows a live path (server.js `live`) over one WebSocket. `start()` loads the view from its
// route (the group's online() rows) and is awaited before any row: it runs at every connect, so a
// page that was away starts over. Then onRows(rows) as rows are written, oldest first, and
// onDeletes(keys) for deleted rows; the first rows repeat the last seconds, so apply them by key.
// After three refused sockets in a row (the app's follower limit, a network that blocks them)
// start() runs again every 2 s instead, slower after each further refusal, and a socket is tried
// again every 30 s. A socket that says nothing for 45 s (the reader beats every 15 s) is closed and
// opened again. A hidden tab lets go and starts over when shown. Returns a function that stops it.
export function follow(path, { start, onRows, onDeletes = () => {} }) {
  let on = true;
  let socket = null;
  let timer = null;
  let failed = 0;
  let asking = 0; // the poll in charge; a newer one or a socket ends it
  const visible = () => document.visibilityState === "visible";
  async function poll() {
    const mine = (asking += 1);
    const until = Date.now() + 30_000;
    while (on && !socket && visible() && mine === asking) {
      if (Date.now() > until) return connect(); // a socket may be free again; one more refusal comes back here
      await start().catch(() => {});
      await sleep(Math.min(2 * (failed - 2), 16)); // slower with every refusal: many refused pages ask less
    }
  }
  function connect() {
    clearTimeout(timer);
    if (!on || socket || !visible()) return;
    const url = new URL(path, location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const mine = (socket = new WebSocket(url));
    let reader = null;
    let ready = Promise.resolve();
    let quiet = null;
    mine.onmessage = (event) => {
      const message = JSON.parse(event.data);
      clearTimeout(quiet);
      quiet = setTimeout(() => mine.close(), 45_000);
      if (message.start) {
        reader = message.reader;
        ready = start().catch(() => {});
        return;
      }
      if (message.reader !== reader) return mine.close();
      failed = 0; // a reader that lives: one that starts and ends at once still counts as a refusal
      ready = ready.then(() => {
        if (!on || socket !== mine) return;
        if (message.deletes?.length) onDeletes(message.deletes);
        if (message.rows?.length) onRows(message.rows);
      });
    };
    mine.onclose = () => {
      clearTimeout(quiet);
      if (socket !== mine) return;
      socket = null;
      if (!on || !visible()) return;
      failed += 1;
      if (failed < 3) timer = setTimeout(connect, WAITS[failed - 1] * 1000);
      else poll();
    };
  }
  const shown = () => {
    if (visible()) return connect();
    clearTimeout(timer);
    asking += 1;
    socket?.close();
  };
  document.addEventListener("visibilitychange", shown);
  connect();
  return () => {
    on = false;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", shown);
    socket?.close();
  };
}

// Loads one view: `render` fetches with getJSON and fills `target`. The first load shows
// skeleton lines; a load that asks something else keeps the content, dimmed, and one that asks the
// same again keeps it as it is. An error of the route shows in its place, with Retry, and the view is
// drawn again once the route answers. When loads of one target overlap, what the newest found stays: a
// late answer to an earlier one is dropped. Both hold for the calls `render` makes before its first
// await: start them together (Promise.all), not one after the other. What stands behind a dropped call in `render` never runs, so a page that keeps something
// for later keeps the answer and never the call.
export async function load(target, render, lines = 3) {
  const table = target.closest("table");
  const wrap = (...nodes) => {
    if (target.tagName !== "TBODY") return nodes;
    const cell = make("td");
    cell.colSpan = table.querySelectorAll("thead th").length || 1;
    cell.append(...nodes);
    const row = make("tr");
    row.append(cell);
    return [row];
  };
  if (target.dataset.loaded === undefined) {
    target.replaceChildren(...wrap(...Array.from({ length: lines }, () => make("div", "loading"))));
  }
  const view = views.get(target) ?? { newest: null, shown: 0, asked: null, ends: new Map() };
  views.set(target, view);
  const mine = { view, number: (view.newest?.number ?? 0) + 1, asked: "", running: true, target, render, lines };
  view.newest = mine;
  const dim = () => {
    const { running, asked } = view.newest;
    if (running && target.dataset.loaded !== undefined && (!asked || asked !== view.asked)) target.setAttribute("aria-busy", "true");
    else target.removeAttribute("aria-busy");
  };
  const fill = (asked) => {
    Object.assign(view, { shown: mine.number, asked });
    for (const [number, end] of view.ends) if (number < mine.number) end();
  };
  const outer = asker;
  try {
    asker = mine;
    let rendered;
    try { rendered = render(); } finally { asker = outer; }
    dim();
    await Promise.race([rendered, new Promise((end) => view.ends.set(mine.number, end))]);
    if (view.shown > mine.number) return;
    fill(mine.asked);
    target.dataset.loaded = "";
  } catch (error) {
    if (view.shown > mine.number) return;
    fill(null); // an error is no answer to what was asked: Retry dims it
    const retry = make("button", "retry", "Retry");
    retry.type = "button";
    retry.addEventListener("click", () => { askNow(); load(target, render, lines); });
    const message = make("p", error.waiting ? "empty" : "error", error.message);
    message.append(retry);
    target.replaceChildren(...wrap(message));
  } finally {
    mine.running = false;
    view.ends.delete(mine.number);
    dim();
  }
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
