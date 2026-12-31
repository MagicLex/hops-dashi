import { getJSON, load, postJSON } from "./hops.js";
import { searchField } from "./search.js";

// The line above stays first: every view loads through load() and getJSON() (a write through
// postJSON), never a fetch of its own, so the page shows skeletons while the app logs in or a
// model starts, says by itself since when its data is away, and fills once it is back.
// No build step and no CDN: the app runs air-gapped. Every URL is relative so
// the Hopsworks proxy mount works without the app knowing its prefix. Charts are
// Chart.js (static/vendor/), styled once by static/chart-theme.js. An agent's reply is
// Markdown, shown with renderMarkdown (marked and DOMPurify, also in static/vendor/).
export { getJSON, load, postJSON };
// The mode button, the tabs and the motion below run on every page that loads this file.

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// An agent's reply is model output, so untrusted: marked turns its Markdown into HTML and
// DOMPurify removes scripts, event handlers, styles, images and forms before it reaches the
// page. Tables get the skeleton's table look and scroll in .table-wrap; code is .markdown pre.
export function renderMarkdown(element, text) {
  const html = marked.parse(String(text ?? ""), { async: false, gfm: true, breaks: true });
  const clean = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["style", "img", "form", "input", "button", "textarea", "select"],
    FORBID_ATTR: ["style"],
    RETURN_DOM_FRAGMENT: true,
  });
  // A link opens in its own tab with no opener or referrer, so a click does not hand this
  // page to a URL the reply chose.
  for (const link of clean.querySelectorAll("a[href]")) {
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
  for (const table of clean.querySelectorAll("table")) {
    const wrap = el("div", "table-wrap");
    table.replaceWith(wrap);
    wrap.append(table);
  }
  element.classList.add("markdown");
  element.replaceChildren(clean);
}

// Tabs (look.md, Components): a click selects a tab and shows the panel its aria-controls
// names; the arrow keys, Home and End move along the list. Listening on the document covers
// tabs written into the page later.
document.addEventListener("click", (event) => {
  const tab = event.target.closest?.('.tabs [role="tab"]');
  if (!tab) return;
  for (const other of tab.closest(".tabs").querySelectorAll('[role="tab"]')) {
    const selected = other === tab;
    other.setAttribute("aria-selected", String(selected));
    other.tabIndex = selected ? 0 : -1;
    const panel = document.getElementById(other.getAttribute("aria-controls"));
    if (panel) panel.hidden = !selected;
  }
});
document.addEventListener("keydown", (event) => {
  const tab = event.target.closest?.('.tabs [role="tab"]');
  if (!tab) return;
  const tabs = [...tab.closest(".tabs").querySelectorAll('[role="tab"]')];
  const last = tabs.length - 1;
  const at = tabs.indexOf(tab);
  const to = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  tabs[to].focus();
  tabs[to].click();
});

// Colour mode (look.md, Modes): the system's choice until the mode button is clicked;
// the pick is kept in localStorage and applied by index.html before the first paint.
const root = document.documentElement;
const isDark = () => (root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches);
function paintMode() {
  const button = document.getElementById("mode");
  if (button) button.textContent = isDark() ? "Light" : "Dark";
  window.hopsChart?.theme(isDark());
}
document.addEventListener("click", (event) => {
  if (!event.target.closest?.("#mode")) return;
  root.dataset.theme = isDark() ? "light" : "dark";
  try { localStorage.setItem("hops-theme", root.dataset.theme); } catch {}
  paintMode();
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paintMode);
paintMode();

// A value in words, by its format: "number" (grouped), "percent" (a fraction: 0.42 is 42%),
// "decimal:<n>", "currency:<ISO code>", "date", "datetime" (a date with hours and minutes), or
// none (the value as it is, a number grouped). A value that is no date stays as it is, and a plain
// day ("2026-10-30") is that day for every viewer, with no time.
export function format(value, spec = "") {
  if (value === null || value === undefined || value === "") return "";
  const [kind, arg] = String(spec).split(":");
  const n = Number(value);
  if (kind === "date" || kind === "datetime") {
    const at = new Date(value);
    if (Number.isNaN(at.getTime())) return String(value);
    // The browser reads a plain day as midnight UTC: west of it, the viewer's zone would write the day before.
    const zone = /^\d{4}-\d{2}-\d{2}$/.test(value) ? { timeZone: "UTC" } : kind === "datetime" ? { timeStyle: "short" } : {};
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", ...zone }).format(at);
  }
  if (!Number.isFinite(n) || typeof value === "boolean") return String(value);
  if (kind === "percent") return new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 }).format(n);
  if (kind === "currency") return new Intl.NumberFormat(undefined, { style: "currency", currency: arg || "USD" }).format(n);
  if (kind === "decimal") return new Intl.NumberFormat(undefined, { minimumFractionDigits: Number(arg) || 0, maximumFractionDigits: Number(arg) || 0 }).format(n);
  if (typeof value === "string" && !kind) return value;
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(n);
}

// A display figure (look.md, .display .figure): the value formatted, its currency sign, decimals
// and % wrapped in .unit spans, which wear the accent.
export function figure(element, value, spec = "") {
  const [kind, arg] = String(spec).split(":");
  const n = Number(value);
  element.title = format(value, spec);
  if (!Number.isFinite(n) || !["percent", "currency", "decimal"].includes(kind)) {
    element.textContent = element.title;
    return;
  }
  const options = kind === "percent" ? { style: "percent", maximumFractionDigits: 1 }
    : kind === "currency" ? { style: "currency", currency: arg || "USD" }
    : { minimumFractionDigits: Number(arg) || 0, maximumFractionDigits: Number(arg) || 0 };
  const unit = new Set(["currency", "decimal", "fraction", "percentSign"]);
  element.replaceChildren(...new Intl.NumberFormat(undefined, options).formatToParts(n).map((p) =>
    unit.has(p.type) ? el("span", "unit", p.value) : document.createTextNode(p.value)));
}

// Rows into a table body. A column is a key of the row or a function of it, or [that, a format
// spec]. A number is right-aligned (td.num); a function may return a node (a .badge, a .bar).
// With no rows the body holds `empty`, a sentence, across the table.
export function rowsTable(tbody, rows, columns, { empty = "Nothing yet" } = {}) {
  if (!rows.length) {
    const cell = el("td");
    cell.colSpan = columns.length;
    cell.append(el("p", "empty", empty));
    const row = el("tr");
    row.append(cell);
    tbody.replaceChildren(row);
    return;
  }
  tbody.replaceChildren(...rows.map((item) => {
    const row = el("tr");
    for (const column of columns) {
      const [pick, spec] = Array.isArray(column) ? column : [column];
      const value = typeof pick === "function" ? pick(item) : item[pick];
      const numeric = typeof value === "number" || ["number", "percent", "decimal", "currency"].includes(String(spec).split(":")[0]);
      const cell = el("td", numeric ? "num" : "");
      cell.append(value instanceof Node ? value : format(value, spec));
      row.append(cell);
    }
    return row;
  }));
}

// A value kept in this browser as JSON: store(key, fallback) reads it, store.set(key, value)
// writes it. The key carries the page's path, since every app behind one Hopsworks proxy shares
// an origin. With storage off or a value that is no JSON, a read gives the fallback.
export function store(key, fallback) {
  try {
    const kept = localStorage.getItem(`${location.pathname}:${key}`);
    return kept === null ? fallback : JSON.parse(kept);
  } catch {
    return fallback;
  }
}
store.set = (key, value) => {
  try { localStorage.setItem(`${location.pathname}:${key}`, JSON.stringify(value)); } catch {}
};

// A page published through Hopsable carries the host's "Made in Hopsable" mark; the page's own
// mark in its foot then goes, so there is one.
if (document.getElementById("hopsable-made")) {
  for (const mark of document.querySelectorAll(".foot .made")) mark.remove();
}

// Motion answers an action, never a load: app.css animates only under .acted.
for (const type of ["pointerdown", "keydown"]) {
  addEventListener(type, () => root.classList.add("acted"), { once: true });
}

// The views of the bar. onView("orders", (id) => ...) runs when the view opens and when its record changes, id "" for none.
// go("orders", id) opens a view, or a record in it.
const { onView, go } = (() => {
  const views = [...document.querySelectorAll(".product > .view")];
  const opens = {};
  const place = () => {
    const [name, ...rest] = location.hash.slice(1).split("/");
    const view = views.find((v) => v.dataset.view === name) ?? views[0];
    let id = "";
    try { id = view?.dataset.view === name ? decodeURIComponent(rest.join("/")) : ""; } catch {}
    return { view, id };
  };
  // The view in use stands in the bar. The names grow when the page's font arrives after the first drawing, so it is looked at again then.
  const bring = () => {
    const a = document.querySelector(".views a[aria-current]");
    if (!a) return;
    const bar = a.parentElement, at = a.getBoundingClientRect(), room = bar.getBoundingClientRect();
    if (at.left < room.left || at.right > room.right) bar.scrollLeft += at.left - room.left - (room.width - at.width) / 2;
  };
  const widths = new ResizeObserver(bring);
  for (const a of document.querySelectorAll(".views, .views a")) widths.observe(a);
  const show = () => {
    const { view, id } = place();
    for (const v of views) v.hidden = v !== view;
    for (const a of document.querySelectorAll(".views a")) {
      if (a.hash.slice(1) !== view?.dataset.view) { a.removeAttribute("aria-current"); continue; }
      a.setAttribute("aria-current", "page");
    }
    bring();
    opens[view?.dataset.view]?.(id);
  };
  addEventListener("hashchange", show);
  show();

  // No column is cut by the edge: a table hides its last ones until the others fit, the name and one more at the least. The
  // name is the first column of words, and it keeps the room of its longest one, up to 60 percent of the table or 288 px.
  const names = new WeakMap();
  const phone = matchMedia("(max-width: 40rem)");
  const put = (at, key, text) => { if (!text) delete at.dataset[key]; else if (at.dataset[key] !== text) at.dataset[key] = text; };
  const drawn = "a, img, svg, canvas, video, meter, progress, input, select, button";
  // Two cells are the same when nothing in them differs: "Planned" in red says more than "Planned", and a bar has no words.
  const looks = (td) => [td.className, td.style.cssText, td.innerHTML].join("|");
  // A short value stays in one piece with its head: a line breaks between two of them. The unit of a head such as "Late, %" or
  // "Late (%)" stands behind a bare number, a percent sign as format() writes it. The year of "Sales, 2025" is no unit.
  const saysIn = (th, text) => {
    let says = text;
    if (th.classList.contains("num")) {
      const label = th.textContent.trim();
      const [, head, a, b] = /^(.*?)(?:, ((?!\d)\S{1,8})| \(((?!\d)\S{1,8})\))?$/s.exec(label);
      const unit = a ?? b;
      if (unit && /^[\d\s.,'’+−–±-]*\d$/.test(text)) says = head + " " + text + (unit === "%" ? format(0, "percent").replace(/\d/, "") : " " + unit);
      else says = (unit && text.endsWith(unit) ? head : label) + " " + text;
    }
    return says.length > 28 ? says : says.replace(/\s+/g, "\u00a0");
  };
  const fit = (wrap) => {
    const table = wrap.querySelector("table");
    if (!table || !wrap.clientWidth) return;
    delete table.dataset.fit;
    delete table.dataset.act;
    delete table.dataset.same;
    const heads = [...(table.tHead?.rows[0]?.cells ?? [])];
    // The columns under a head that spans several cannot be told by its cells: such a table is left as it is, and scrolls.
    if (heads.some((th) => th.colSpan > 1)) {
      put(wrap, "says", "");
      for (const td of table.querySelectorAll("[data-more]")) put(td, "more", "");
      return;
    }
    const name = heads.findIndex((th) => !th.classList.contains("num") && th.textContent.trim().length > 1);
    if (name >= 0 && name < 3) {
      table.dataset.name = String(name + 1);
      // Only a name that is new is measured: a live table changes its figures many times and its names hardly ever.
      const known = names.get(table) ?? { texts: new Set(), widest: 0 };
      names.set(table, known);
      const fresh = [...table.rows].slice(0, 2000).map((tr) => tr.cells[name]).filter((td) => td?.colSpan === 1 && !known.texts.has(td.textContent));
      if (fresh.length) {
        table.dataset.measure = "";
        const range = document.createRange();
        for (const td of fresh) {
          range.selectNodeContents(td);
          known.widest = Math.max(known.widest, range.getBoundingClientRect().width);
          known.texts.add(td.textContent);
        }
        delete table.dataset.measure;
      }
      table.style.setProperty("--name-room", Math.ceil(Math.min(known.widest + 17, wrap.clientWidth * 0.6, Math.max(288, known.widest * 0.55))) + "px");
    }
    // A row of its own kind, such as "No match" over all columns, takes no part.
    const rows = [...table.tBodies].flatMap((b) => [...b.rows]).filter((tr) => tr.cells.length === heads.length);
    const same = rows.length < 5 ? [] : heads.map((_, i) => i).filter((i) => i !== name && i < 15 && !rows[0].cells[i].querySelector(rows[0].cells[i].textContent.trim() ? drawn : "*") && rows.every((tr) => looks(tr.cells[i]) === looks(rows[0].cells[i])));
    if (same.length) table.dataset.same = same.map((i) => i + 1).join(" ");
    put(wrap, "says", same.flatMap((i) => { const text = rows[0].cells[i].textContent.trim(); return text ? [heads[i].textContent.trim() + ": " + text] : []; }).join("\u00a0· "));
    const shown = columns(wrap, table, heads, name, same);
    if (name < 0) return;
    const under = phone.matches ? heads.map((_, i) => i).filter((i) => i >= shown && !same.includes(i) && !(table.dataset.act === "" && i === heads.length - 1)) : [];
    for (const tr of rows) put(tr.cells[name], "more", under.flatMap((i) => { const text = tr.cells[i].textContent.trim(); return text ? [saysIn(heads[i], text)] : []; }).slice(0, 3).join("\u00a0· "));
  };
  // How many columns stand, from the first on.
  const columns = (wrap, table, heads, name, same) => {
    if (wrap.scrollWidth <= wrap.clientWidth || heads.length < 3) return heads.length;
    const last = heads.at(-1);
    const acts = heads.length - 1 > name + 1 && [...table.tBodies].some((b) => [...b.rows].slice(0, 20).some((tr) => tr.lastElementChild?.querySelector("button")));
    if (acts) table.dataset.act = "";
    const edge = wrap.getBoundingClientRect().left + wrap.clientWidth - (acts ? last.offsetWidth : 0);
    // The columns before the first one that does not fit. One that is gone has no place, and one more than the name stands beside it.
    const over = heads.findIndex((th, i) => !same.includes(i) && (acts && th === last || th.getBoundingClientRect().right > edge + 0.5));
    const whole = over < 0 ? heads.length : over;
    const next = heads.findIndex((_, i) => i > name && !same.includes(i));
    const shown = Math.min(15, Math.max(acts || next < 0 ? name + 1 : next + 1, acts ? 1 : 2, whole));
    table.dataset.fit = String(shown);
    return shown;
  };
  const sizes = new ResizeObserver((all) => all.forEach((one) => fit(one.target)));
  // On a phone the filters of a toolbar fold behind one button (app.css), and it names the ones that are set.
  const fold = (bar) => {
    const fields = [...bar.querySelectorAll('select, input:not([type="search"])')];
    if (fields.length < 2) return;
    let button = bar.querySelector(":scope > .fold");
    if (!button) {
      button = el("button", "secondary fold", "Filters");
      button.type = "button";
      button.onclick = () => button.setAttribute("aria-expanded", String(bar.classList.toggle("is-open")));
      button.setAttribute("aria-expanded", String(bar.classList.contains("is-open")));
      const place = (field) => { while (field.parentElement !== bar) field = field.parentElement; return field; };
      const places = fields.map(place).filter((at) => !at.querySelector("button, h2"));
      if (places.length < 2) return;
      places[0].before(button);
      for (const at of places) at.classList.add("folds");
      bar.addEventListener("change", () => fold(bar));
    }
    const set = fields.flatMap((f) => (f.matches("select") ? (f.selectedIndex > 0 ? [f.selectedOptions[0].textContent.trim()] : []) : ["checkbox", "radio"].includes(f.type) ? (f.checked ? [(f.labels?.[0]?.textContent ?? f.getAttribute("aria-label") ?? "").trim() || "on"] : []) : f.value.trim() ? [f.value.trim()] : []));
    const says = ["Filters", ...set].join(" · ");
    if (button.textContent !== says) button.textContent = says;
  };

  const watched = new WeakSet();
  const watch = () => {
    document.querySelectorAll(".product .toolbar").forEach(fold);
    for (const wrap of document.querySelectorAll(".product .table-wrap")) {
      if (watched.has(wrap)) continue;
      watched.add(wrap);
      sizes.observe(wrap);
      new MutationObserver(() => fit(wrap)).observe(wrap, { childList: true, subtree: true });
    }
  };
  new MutationObserver(watch).observe(document.querySelector("main"), { childList: true, subtree: true });
  watch();

  return {
    onView(name, open) {
      opens[name] = open;
      const { view, id } = place();
      if (view?.dataset.view === name) open(id);
    },
    go(name, id = "") {
      location.hash = id === "" ? name : name + "/" + encodeURIComponent(id);
    },
  };
})();

// ---- What every view of hops-dashi shares ----
const DAY = 864e5;
const inUtc = (value, options) => new Intl.DateTimeFormat(undefined, { timeZone: "UTC", ...options }).format(new Date(value));
const shortDay = (value) => inUtc(value, { day: "numeric", month: "short" });
const longTime = (value) => `${inUtc(value, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })} UTC`;
const plural = (n, one, many = `${one}s`) => `${format(n)} ${n === 1 ? one : many}`;
// Twenty holds contacts without a name: the start of their ID tells them apart.
const nameOf = (person) => person.name || `No name (${String(person.person_id).slice(0, 4)})`;
const plainWords = (text) => { const t = String(text ?? "").replaceAll("_", " "); return t.charAt(0).toUpperCase() + t.slice(1); };
// Whole units, the same in every column.
const money = (amount, currency) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 0, ...(currency && { style: "currency", currency }) }).format(amount);
const cameFrom = (source) => (source === "internal" ? "from your own site" : source === "direct" ? "came directly" : `came from ${source}`);
const regions = new Intl.DisplayNames(undefined, { type: "region" });
const countryName = (code) => { try { return code ? regions.of(code) : ""; } catch { return code; } };
const KINDS = { work: "work", free: "free", study: "school or university", none: "no" };

const about = getJSON("api/about");
about.then((it) => {
  document.getElementById("age").textContent = `${it.example ? "Example data" : "Read"}, ${inUtc(it.now, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} UTC`;
}, () => {});

// Marks of the team: person -> { state, back_on, marked_by, marked_at }. The lists stand without them.
let marks = new Map();
let laterDays = 3;
let marksFault = "The marks are still loading.";
const onMarks = [];
function takeMarks(answer) {
  marks = new Map(answer.marks.map((mark) => [mark.person_id, mark]));
  laterDays = answer.later_days;
  marksFault = "";
  for (const draw of onMarks) draw();
}

// What a score is about, in words. A score always comes with how often its kind was right (docs/contract.md).
const RECIPES = {
  deal_won: { question: "Will this open deal be won?", right: "won", rows: "deals" },
  account_returns: { question: "Will this new account come back between day 2 and day 15?", right: "came back", rows: "accounts" },
};
const recipeOf = (name) => RECIPES[name] ?? { question: plainWords(name), right: "were right", rows: "rows" };
const stateWords = (state) => ({ live: "Live", trial: "On trial", too_few: "Too few cases" })[state] ?? plainWords(state);
const percent = (share) => new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 }).format(share);
const hitWords = (run) => `Of the ${format(run.top_rows)} ${recipeOf(run.recipe).rows} it put on top in its test, ${format(run.top_hits)} ${recipeOf(run.recipe).right}. The plain rule found ${format(run.baseline_hits)}: ${run.baseline_name}.`;
// Stands with every list that shows a chance: what it is a chance of, and how often it was right.
const chanceNote = (run) => (run ? `Chance: ${recipeOf(run.recipe).question} ${stateWords(run.state)}. ${hitWords(run)}${run.state === "trial" ? " It orders no list." : ""}` : "");
const chanceOf = (person) => (typeof person.score === "number" ? percent(person.score) : "");
function reasonsOf(text) {
  try { const reasons = JSON.parse(text ?? "[]"); return Array.isArray(reasons) ? reasons.slice(0, 3) : []; } catch { return []; }
}
function reasonList(text) {
  const ul = el("ul", "person-list");
  ul.append(...reasonsOf(text).map((reason) => { const li = el("li", "", reason.text); li.append(el("small", "", `${reason.effect < 0 ? "Lowers" : "Raises"} it by ${Math.abs(reason.effect * 100).toFixed(0)} points`)); return li; }));
  return ul;
}

// The record of a person, by Twenty's ID, or by a visitor of Umami as "?umami=...&session=...". `place` is an aside of a .workbench; `extra` gives the actions of the view it stands in, once `ready`.
function showPerson(place, id, { back, extra, ready } = {}) {
  place.hidden = !id;
  if (!id) return place.replaceChildren();
  const close = el("button", "secondary person-close", "Back to the list");
  close.type = "button";
  close.onclick = back;
  const box = el("div", "person-record");
  place.replaceChildren(close, box);
  place.scrollTop = 0;
  load(box, async () => {
    const [record, it] = await Promise.all([getJSON(`api/person?${id.startsWith("?") ? id.slice(1) : `person=${encodeURIComponent(id)}`}`), about, ready]);
    if (!record.person) return box.replaceChildren(el("p", "empty", "No contact for this visitor yet"));
    drawPerson(box, record, it, extra);
  });
}

function drawPerson(box, { person, scores, links, touches, deals, colleagues }, { example }, extra) {
  const list = (items) => { const ul = el("ul", "person-list"); ul.append(...items); return ul; };
  const item = (main, small) => { const li = el("li"); li.append(main, el("small", "", small)); return li; };
  const facts = (pairs) => {
    const dl = el("dl", "props");
    for (const [label, value] of pairs) if (value) dl.append(el("dt", "", label), el("dd", "", value));
    return dl;
  };
  const acts = el("div", "person-acts");
  for (const [label, href] of [["Open in Twenty", person.twenty_url], ["Open in Umami", links[0]?.umami_url]]) {
    const usable = !example && /^https?:\/\//.test(href ?? "");
    const opens = el(usable ? "a" : "button", usable ? "" : "secondary", label);
    if (usable) Object.assign(opens, { href, target: "_blank", rel: "noopener" });
    else Object.assign(opens, { type: "button", disabled: true });
    acts.append(opens);
  }
  const visits = new Map();
  for (const touch of touches) visits.set(touch.visit_id, [touch, ...(visits.get(touch.visit_id) ?? [])]);
  const history = [...visits.values()].map((steps) => item(steps.map((step) => plainWords(step.name || step.path)).join(", "),
    `${longTime(steps[0].at)}, ${steps[0].site}, ${cameFrom(steps[0].source)}`));
  const work = [person.job_title, person.company_name].filter(Boolean).join(", ");
  box.replaceChildren(el("h2", "", nameOf(person)), el("p", "person-line", work || "No company in Twenty"), ...(extra ? [extra(person)] : []), acts,
    ...(example ? [el("p", "person-note", "Example data: there is no Twenty or Umami behind these two buttons.")] : []),
    ...scores.flatMap((score) => [el("h3", "", recipeOf(score.recipe).question), el("p", "", `${percent(score.score)}, ${stateWords(score.state).toLowerCase()}`), el("p", "person-note", hitWords(score)), reasonList(score.reasons)]),
    el("h3", "", "In Twenty"),
    facts([["Contact since", longTime(person.created_at)], ["Came in by", person.source], ["E-mail", `${KINDS[person.email_kind] ?? person.email_kind} address`], ["Employees", format(person.company_employees)], ["Country", countryName(person.country)]]),
    el("h3", "", "Deals"),
    deals.length ? list(deals.map((deal) => item(`${deal.name}: ${money(deal.amount, deal.currency)}`,
      deal.won === null ? `Open since ${shortDay(deal.created_at)}, stage ${plainWords(deal.stage).toLowerCase()}` : `${deal.won ? "Won" : "Lost"} on ${longTime(deal.closed_at)}`))) : el("p", "person-line", "No deal"),
    el("h3", "", touches.length === 200 ? "On your sites, the newest 200 steps" : `On your sites, ${plural(visits.size, "visit")}`),
    history.length ? list(history) : el("p", "person-line", "Not seen yet"),
    ...(links.length ? [el("h3", "", "Umami visitors"), list(links.map((link) => item(link.site, `${link.how === "id" ? "Matched by ID" : "Matched by the bridge between two sites"}, last seen ${longTime(link.last_seen)}`)))] : []),
    ...(colleagues.length ? [el("h3", "", `Others at ${person.company_name}`), list(colleagues.map((other) => {
      const link = el("a", "", nameOf(other));
      link.href = `#people/${encodeURIComponent(other.person_id)}`;
      return item(link, other.job_title || "No job title");
    }))] : []));
}

// ---- Today ----
const todayAt = (id) => document.getElementById(`today-${id}`);
const todayPhone = matchMedia("(max-width: 40rem)");
let today = null;
let todayOpen = "";
let todayAll = false;
let todayLoaded;
const todayReady = new Promise((resolve) => (todayLoaded = resolve));

function todayState(person) {
  const mark = marks.get(person.person_id);
  if (mark?.state === "done") return "done";
  return mark?.state === "later" && mark.back_on > today.now.slice(0, 10) ? "later" : "todo";
}
const TODAY_SHOWS = {
  todo: ["To reach", (p) => todayState(p) === "todo"],
  deal: ["To reach, with an open deal", (p) => todayState(p) === "todo" && p.open_deals],
  later: ["Later", (p) => todayState(p) === "later"],
  done: ["Done", (p) => todayState(p) === "done"],
  all: ["All", () => true],
};
const todayRows = () => today.rows.filter(TODAY_SHOWS[todayAt("show").value][1]);

function todayMark(className, left, width) {
  const mark = el("span", `today-mark ${className}`);
  mark.style.left = `${left}%`;
  if (width !== undefined) mark.style.width = `${width}%`;
  return mark;
}

function todayLine(person, place) {
  const line = el("button", "today-line");
  line.type = "button";
  if (person.person_id === todayOpen) line.setAttribute("aria-current", "true");
  line.setAttribute("aria-label", `${nameOf(person)}${person.company_name ? `, ${person.company_name}` : ""}: contact since ${shortDay(person.created_at)}, ${plural(person.visits, "visit")}, not seen for ${plural(person.quiet_days, "day")}`);
  const track = el("span", "today-track");
  const last = place(person.last_seen);
  const begin = Math.max(0, Math.min(place(person.created_at), place(person.visit_list[0][0])));
  track.append(todayMark("today-silent", last, 100 - last), todayMark("today-active", begin, last - begin),
    ...person.visit_list.map(([at]) => place(at)).filter((x) => x >= 0).map((x) => todayMark("today-visit", x)),
    todayMark("today-ring", place(person.created_at)));
  const who = el("span", "today-who");
  who.append(el("b", "", nameOf(person)), el("span", "today-firm", person.company_name ?? ""), ...(person.open_deals ? [el("span", "today-deal", money(person.open_amount, person.currency))] : []), el("span", "today-quiet", plural(person.quiet_days, "day")));
  line.append(track, who);
  line.onclick = () => go("today", person.person_id);
  const li = el("li");
  li.append(line);
  return li;
}

function drawTodayCalendar(rows) {
  const now = Date.parse(today.now);
  const from = now - today.days * DAY;
  const place = (at) => ((typeof at === "number" ? at : Date.parse(at)) - from) / (now - from) * 100;
  const days = el("div", "today-days");
  days.setAttribute("aria-hidden", "true");
  const midnight = Math.floor(now / DAY) * DAY;
  for (let back = 0; back <= today.days; back += 1) {
    const at = midnight - back * DAY;
    if ([0, 6].includes(new Date(at).getUTCDay())) {
      const band = el("span", "today-weekend");
      const left = Math.max(0, place(at));
      band.style.left = `${left}%`;
      band.style.width = `${Math.max(0, Math.min(100, place(at + DAY)) - left)}%`;
      days.append(band);
    }
    if (back && back % 5 === 0 && place(at) > 3) {
      const date = el("span", `today-date${back % 10 ? " today-minor" : ""}`, shortDay(at));
      date.style.left = `${place(at)}%`;
      days.append(date);
    }
  }
  days.append(el("span", "today-date today-now", "Today"));
  const few = todayPhone.matches ? 8 : 16;
  const lines = el("ul", "today-lines");
  lines.append(...rows.slice(0, todayAll ? rows.length : few).map((person) => todayLine(person, place)));
  todayAt("cal").replaceChildren(...(rows.length ? [days, lines] : todayAt("show").value === "todo" ? [document.getElementById("empty-today").content.cloneNode(true)] : [el("p", "empty", "Nobody here")]));
  const more = todayAt("more");
  more.hidden = rows.length <= few;
  more.textContent = todayAll ? `Draw the newest ${few} only` : `Draw all ${rows.length} lines`;
}

// Open deals lead the day while their score is live.
function drawTodayDeals() {
  const { deals, run } = today;
  todayAt("deals").hidden = !deals.length;
  if (!deals.length) return;
  todayAt("deals-title").textContent = `${plural(deals[0].total, "open deal")}, ${deals[0].total > deals.length ? `the ${deals.length} with the highest chance times amount` : "highest chance times amount first"}`;
  todayAt("deals-note").textContent = chanceNote(run);
  const body = todayAt("deals-rows");
  rowsTable(body, deals, [
    (d) => { const a = el("a", "", d.deal || "No name"); a.href = `#today/${encodeURIComponent(d.person_id)}`; return a; },
    (d) => money(d.worth, d.currency), (d) => percent(d.score), (d) => money(d.amount, d.currency), nameOf, "company_name", (d) => plainWords(d.stage).toLowerCase(),
  ]);
  for (const row of body.rows) for (const at of [1, 2, 3]) row.cells[at].classList.add("num");
}

function drawToday() {
  if (!today) return;
  drawTodayDeals();
  const show = todayAt("show");
  for (const option of show.options) option.textContent = `${TODAY_SHOWS[option.value][0]} (${today.rows.filter(TODAY_SHOWS[option.value][1]).length})`;
  const count = (span) => today.counts.find((it) => it.span === span) ?? { seen: 0, quiet: 0 };
  const [is, was] = [count("now"), count("before")];
  const share = (it) => (it.seen ? `${it.quiet} of ${it.seen} (${Math.round(it.quiet / it.seen * 100)}%)` : "none");
  const deals = today.rows.filter((person) => person.open_deals);
  const sums = {};
  for (const deal of deals) sums[deal.currency] = (sums[deal.currency] ?? 0) + deal.open_amount;
  todayAt("title").textContent = `${plural(today.rows.filter(TODAY_SHOWS.todo[1]).length, "contact")} to reach`;
  const kinds = today.kinds.map((kind) => KINDS[kind] ?? kind).join(" or ");
  todayAt("why").replaceChildren(`New with a ${kinds} e-mail, seen on day one and not since: `, el("b", "", share(is)), ` in ${today.days} days, ${share(was)} in the ${today.days} before.`,
    ...(deals.length ? [" ", el("b", "", `${deals.length} of them have an open deal, ${Object.entries(sums).map(([currency, sum]) => money(sum, currency)).join(" and ")} in all.`)] : []));

  const rows = todayRows();
  drawTodayCalendar(rows);
  todayAt("table-title").textContent = `${TODAY_SHOWS[show.value][0]}: ${rows.length} of ${today.rows.length}, newest contact first`;
  const body = todayAt("rows");
  rowsTable(body, rows, [
    (p) => { const a = el("a", "", nameOf(p)); a.href = `#today/${encodeURIComponent(p.person_id)}`; return a; },
    "company_name", "quiet_days", (p) => (p.open_deals ? money(p.open_amount, p.currency) : ""), chanceOf, "job_title", (p) => plainWords(p.last_event), "day_one_steps", "visits",
    (p) => sourceName(p.came_from), (p) => shortDay(p.created_at), ["company_employees", "number"], (p) => countryName(p.country),
    (p) => ({ done: "Done", later: `Back ${shortDay(marks.get(p.person_id)?.back_on ?? today.now)}`, todo: "To reach" })[todayState(p)],
  ], { empty: "Nobody here" });
  todayAt("chance").textContent = rows.some(chanceOf) ? chanceNote(today.run) : "";
  rows.forEach((person, i) => {
    const row = body.rows[i];
    for (const at of [3, 4]) row.cells[at].classList.add("num");
    row.classList.add("clickable");
    row.setAttribute("aria-selected", String(person.person_id === todayOpen));
    row.onclick = (event) => { if (!event.target.closest("a")) go("today", person.person_id); };
  });
}

// What the team does with a contact, in its record: done, later, or back on the list.
function todayActions(person) {
  const box = el("div");
  box.id = "today-actions";
  const draw = (fault = "") => {
    const mark = marks.get(person.person_id);
    const acts = el("div", "person-acts");
    const button = (label, className, act) => {
      const b = el("button", className, label);
      b.type = "button";
      b.onclick = act;
      acts.append(b);
      return b;
    };
    const marker = (label, state, className = "") => {
      button(label, className, async () => {
        for (const other of acts.querySelectorAll("button")) other.disabled = true;
        try {
          takeMarks(await postJSON("api/marks", { person_id: person.person_id, state, by: store("by", "") }));
          draw();
        } catch (error) {
          draw(error.message);
        }
      }).disabled = Boolean(marksFault);
    };
    if (mark) marker("Put back on the list", "open", "secondary");
    else {
      marker("Done", "done");
      marker(`Later, in ${laterDays} days`, "later", "secondary");
    }
    const rows = todayRows();
    const next = rows[rows.findIndex((p) => p.person_id === person.person_id) + 1] ?? rows.find((p) => p.person_id !== person.person_id);
    if (next) button("Next contact", "secondary", () => go("today", next.person_id));
    const by = el("label", "person-by", "Your name");
    const input = el("input");
    input.maxLength = 80;
    input.value = store("by", "");
    input.oninput = () => store.set("by", input.value);
    by.append(input);
    const said = mark && `${mark.state === "done" ? "Done" : `Later, back on ${shortDay(mark.back_on)}`}, marked by ${mark.marked_by || "somebody without a name"} on ${longTime(mark.marked_at)}`;
    box.replaceChildren(acts, ...(mark ? [] : [by]), ...[said, fault || marksFault].filter(Boolean).map((text) => el("p", "person-note", text)));
  };
  draw();
  box.addEventListener("marks", () => draw());
  return box;
}

todayAt("show").onchange = () => { todayAll = false; drawToday(); };
todayAt("more").onclick = () => { todayAll = !todayAll; drawToday(); };
todayPhone.addEventListener("change", drawToday);
onMarks.push(drawToday);
getJSON("api/marks").then(takeMarks, (error) => { marksFault = `Marks are off: ${error.message}`; }).finally(() => todayAt("actions")?.dispatchEvent(new Event("marks")));

onView("today", (id) => {
  const changed = id !== todayOpen;
  todayOpen = id;
  if (today) drawToday();
  else load(todayAt("cal"), async () => {
    today = await getJSON("api/today");
    todayLoaded();
    drawToday();
  });
  if (changed) showPerson(todayAt("record"), id, {
    ready: todayReady,
    back: () => go("today"),
    extra: (person) => (today.rows.some((p) => p.person_id === person.person_id) ? todayActions(person) : el("p", "person-note", "Not on today's list")),
  });
});

// ---- Find a person or a company from any view ----
const findInput = el("input");
Object.assign(findInput, { type: "search", placeholder: "Find a person or company" });
findInput.setAttribute("aria-label", "Find a person or company");
document.getElementById("find").append(findInput);
const nobody = [];
const setFind = searchField(findInput, () => today?.rows ?? nobody, (person) => {
  if (!person) return;
  go("people", person.person_id);
  setFind(null);
}, { name: nameOf, detail: (person) => person.company_name ?? "", also: (person) => (person.company_name ? [person.company_name] : []), more: (text) => getJSON(`api/find?q=${encodeURIComponent(text)}`) });

// ---- People ----
const peopleAt = (id) => document.getElementById(`people-${id}`);
const PEOPLE_FILTERS = ["seen", "deals", "kind", "order"];
let peopleRows = null;
let peoplePage = 0;
let peopleOpen = "";

function markPeople() {
  peopleRows?.forEach((person, i) => peopleAt("rows").rows[i].setAttribute("aria-selected", String(person.person_id === peopleOpen)));
}

function loadPeople() {
  const asked = new URLSearchParams(PEOPLE_FILTERS.map((name) => [name, peopleAt(name).value]));
  asked.set("page", peoplePage);
  const page = peoplePage;
  return load(peopleAt("rows"), async () => {
    const { rows, run, page_size: size } = await getJSON(`api/people?${asked}`);
    const total = rows[0]?.total ?? 0;
    peopleRows = rows;
    const body = peopleAt("rows");
    rowsTable(body, rows, [
      (p) => { const a = el("a", "", nameOf(p)); a.href = `#people/${encodeURIComponent(p.person_id)}`; return a; },
      "company_name", (p) => (p.last_seen ? inUtc(p.last_seen, { day: "numeric", month: "short", year: "numeric" }) : "Never"), "visits_now", "visits_before", (p) => (p.open_deals ? money(p.open_amount, p.currency) : ""), chanceOf, "won_deals", "job_title",
      (p) => plainWords(KINDS[p.email_kind] ?? p.email_kind), (p) => (p.came_from ? sourceName(p.came_from) : ""), (p) => inUtc(p.created_at, { day: "numeric", month: "short", year: "numeric" }), ["company_employees", "number"], (p) => countryName(p.country),
    ], { empty: "Nobody matches these filters" });
    rows.forEach((person, i) => {
      const row = body.rows[i];
      for (const at of [5, 6]) row.cells[at].classList.add("num");
      row.classList.add("clickable");
      row.onclick = (event) => { if (!event.target.closest("a")) go("people", person.person_id); };
    });
    markPeople();
    peopleAt("chance").textContent = rows.some(chanceOf) ? chanceNote(run) : "";
    peopleAt("count").textContent = rows.length ? `${format(page * size + 1)} to ${format(page * size + rows.length)} of ${format(total)}` : "0 people";
    peopleAt("back").disabled = page === 0;
    peopleAt("next").disabled = (page + 1) * size >= total;
    peopleAt("back").title = page === 0 ? "This is the first page" : "";
    peopleAt("next").title = (page + 1) * size >= total ? "This is the last page" : "";
  }, 8);
}

for (const name of PEOPLE_FILTERS) {
  const kept = store(`people-${name}`, null);
  if (kept && [...peopleAt(name).options].some((option) => option.value === kept)) peopleAt(name).value = kept;
  peopleAt(name).addEventListener("change", () => {
    store.set(`people-${name}`, peopleAt(name).value);
    peoplePage = 0;
    loadPeople();
  });
}
for (const [name, step] of [["back", -1], ["next", 1]]) {
  peopleAt(name).onclick = async () => {
    peoplePage += step;
    await loadPeople();
    peopleAt("title").scrollIntoView({ block: "center" });
  };
}

onView("people", (id) => {
  const changed = id !== peopleOpen;
  peopleOpen = id;
  if (peopleRows) markPeople();
  else {
    loadPeople();
    getJSON("api/people/counts").then((it) => {
      peopleAt("title").textContent = `${format(it.seen_now)} of ${format(it.people)} people seen in the last 30 days`;
      peopleAt("why").textContent = `${format(it.seen_before)} in the 30 days before. ${format(it.never_seen)} were never seen on your sites.`;
    }, () => {});
  }
  if (changed) showPerson(peopleAt("record"), id, {
    back: () => go("people"),
    extra: (person) => {
      if (!today?.rows.some((p) => p.person_id === person.person_id)) return "";
      const link = el("a", "", "On today's list");
      link.href = `#today/${encodeURIComponent(person.person_id)}`;
      const acts = el("div", "person-acts");
      acts.append(link);
      return acts;
    },
  });
});

// Links from Umami and Twenty: /?person=, /?umami= and /?session= open the person (docs/contract.md).
{
  const from = new URLSearchParams(location.search);
  const asked = new URLSearchParams(["person", "umami", "session"].filter((key) => from.get(key)).map((key) => [key, from.get(key)]));
  if (asked.size) {
    history.replaceState(null, "", `${location.pathname}#people/${encodeURIComponent(`?${asked}`)}`);
    dispatchEvent(new HashChangeEvent("hashchange"));
  }
}

// ---- Traffic ----
const trafficAt = (id) => document.getElementById(`traffic-${id}`);
const sourceName = (source) => (source === "direct" ? "Direct" : source === "internal" ? "Your own site" : source);
const onePlace = (part, whole) => (whole ? new Intl.NumberFormat(undefined, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(part / whole) : "");
const TRAFFIC_ENOUGH = 100; // visitors a source needs before its share is named in the heading
const TRAFFIC_ROWS = 8;
const TRAFFIC_DOTS = 6; // that stand on each other in one week
let traffic = null;
let trafficOpen = "";

function trafficRow(row, weeks, { top, each }) {
  const line = el("button", "traffic-row");
  line.type = "button";
  if (row.source === trafficOpen) line.setAttribute("aria-current", "true");
  line.setAttribute("aria-label", `${sourceName(row.source)}: ${plural(row.visitors, "visitor")} in ${traffic.days} days, ${format(row.known)} known`);
  const cells = el("span", "traffic-cells");
  cells.style.gridTemplateColumns = `repeat(${weeks}, minmax(0, 1fr))`;
  for (let back = weeks - 1; back >= 0; back -= 1) {
    const it = traffic.weeks.find((week) => week.source === row.source && week.week === back);
    const cell = el("span", "traffic-week");
    if (it?.visitors) {
      cell.title = `${shortDay(Date.parse(traffic.now) - (back * 7 + 6) * DAY)} to ${shortDay(Date.parse(traffic.now) - back * 7 * DAY)}: ${plural(it.visitors, "visitor")}, ${format(it.known)} known`;
      const all = el("span", "traffic-all");
      all.style.height = `${Math.min(1, it.visitors / top) * 100}%`;
      const known = el("span", "traffic-known");
      known.append(...Array.from({ length: Math.ceil(it.known / each) }, () => el("i")));
      cell.append(all, known);
      if (it.visitors > top) cell.append(el("span", "traffic-over", format(it.visitors)));
    }
    cells.append(cell);
  }
  const who = el("span", "traffic-who");
  who.append(el("b", "", sourceName(row.source)), el("span", "", `${onePlace(row.known, row.visitors) || "none"} known`), el("span", "", plural(row.visitors, "visitor")));
  line.append(cells, who);
  line.onclick = () => go("traffic", row.source);
  const li = el("li");
  li.append(line);
  return li;
}

function drawTraffic() {
  if (!traffic) return;
  const { rows, days, compared, now } = traffic;
  const all = rows.reduce((sum, row) => ({ visitors: sum.visitors + row.visitors, known: sum.known + row.known, visitors_before: sum.visitors_before + row.visitors_before, known_before: sum.known_before + row.known_before }), { visitors: 0, known: 0, visitors_before: 0, known_before: 0 });
  const best = rows.filter((row) => row.visitors >= TRAFFIC_ENOUGH && row.source !== "internal").sort((a, b) => b.known / b.visitors - a.known / a.visitors)[0];
  trafficAt("title").textContent = `${format(all.known)} of ${format(all.visitors)} new visitors are people you know`;
  trafficAt("why").replaceChildren(`${onePlace(all.known, all.visitors) || "None"} in ${days} days, `, compared ? `${onePlace(all.known_before, all.visitors_before) || "none"} in the ${days} before.` : "and no full period before to hold it against.",
    ...(best?.known ? [" ", el("b", "", `${sourceName(best.source)} has the largest share: ${format(best.known)} of ${format(best.visitors)} (${onePlace(best.known, best.visitors)}).`), ` Sources under ${TRAFFIC_ENOUGH} visitors left out.`] : []));

  const weeks = Math.min(traffic.week_count, todayPhone.matches ? 13 : 26);
  const drawn = rows.filter((row) => row.visitors).slice(0, TRAFFIC_ROWS);
  const inSight = traffic.weeks.filter((week) => week.week < weeks && drawn.some((row) => row.source === week.source));
  // A week that is more than twice every other one would flatten the rest: it is cut, and its number stands on it.
  const sizes = inSight.map((week) => week.visitors).sort((a, b) => b - a);
  while (sizes.length > 1 && sizes[0] > 2 * sizes[1]) sizes.shift();
  const each = Math.max(1, Math.ceil(Math.max(0, ...inSight.map((week) => week.known)) / TRAFFIC_DOTS));
  const scale = { top: sizes[0] ?? 1, each };
  trafficAt("dot").textContent = each === 1 ? "One of them who is a contact in Twenty" : `Up to ${each} of them who are contacts in Twenty`;
  const dates = el("div", "traffic-dates");
  for (let back = 4; back < weeks - 1; back += 4) {
    const date = el("span", "today-date", shortDay(Date.parse(now) - back * 7 * DAY));
    date.style.left = `${(weeks - back - 0.5) / weeks * 100}%`;
    dates.append(date);
  }
  dates.append(el("span", "today-date today-now", "Today"));
  const list = el("ul", "traffic-rows");
  list.append(...drawn.map((row) => trafficRow(row, weeks, scale)));
  trafficAt("weeks").replaceChildren(...(drawn.length ? [dates, list] : [el("p", "empty", "No visitors in this time")]));

  trafficAt("table-title").textContent = `${plural(rows.length, "source")}, most visitors first`;
  const body = trafficAt("rows");
  const before = (value) => (compared ? value : "");
  rowsTable(body, rows, [
    (r) => { const a = el("a", "", sourceName(r.source)); a.href = `#traffic/${encodeURIComponent(r.source)}`; return a; },
    "visitors", (r) => before(r.visitors_before), "known", (r) => before(r.known_before), (r) => onePlace(r.known, r.visitors), (r) => before(onePlace(r.known_before, r.visitors_before)), "won_deals", (r) => (r.won_deals ? money(r.won_amount, r.currency) : ""),
  ], { empty: "No visitors in this time" });
  rows.forEach((source, i) => {
    const row = body.rows[i];
    for (const at of [2, 4, 5, 6, 8]) row.cells[at].classList.add("num");
    row.classList.add("clickable");
    row.setAttribute("aria-selected", String(source.source === trafficOpen));
    row.onclick = (event) => { if (!event.target.closest("a")) go("traffic", source.source); };
  });
}

function loadTraffic() {
  const asked = new URLSearchParams({ days: trafficAt("days").value, site: trafficAt("site").value });
  return load(trafficAt("weeks"), async () => {
    traffic = await getJSON(`api/traffic?${asked}`);
    trafficAt("site").replaceChildren(...traffic.sites.map((site) => new Option(site, site, false, site === traffic.site)));
    drawTraffic();
    showSource();
  }, 6);
}

// A source beside the list: its figures and the newest people who first came from it.
function showSource() {
  const place = trafficAt("record");
  place.hidden = !trafficOpen;
  if (!trafficOpen || !traffic) return place.replaceChildren();
  const close = el("button", "secondary person-close", "Back to the list");
  close.type = "button";
  close.onclick = () => go("traffic");
  const source = trafficOpen;
  const row = traffic.rows.find((it) => it.source === source);
  const facts = el("dl", "props");
  const fact = (label, value) => facts.append(el("dt", "", label), el("dd", "num", value));
  if (row) {
    fact("Visitors", `${format(row.visitors)}${traffic.compared ? `, ${format(row.visitors_before)} before` : ""}`);
    fact("Known", `${format(row.known)}${traffic.compared ? `, ${format(row.known_before)} before` : ""}`);
    fact("Won deals", row.won_deals ? `${format(row.won_deals)}, ${money(row.won_amount, row.currency)}` : "0");
  }
  const people = el("div", "person-record");
  place.replaceChildren(close, el("h2", "", sourceName(source)), el("p", "person-line", row ? `${traffic.site}, last ${traffic.days} days` : `No visitor on ${traffic.site} in this time`), facts, people);
  load(people, async () => {
    const found = await getJSON(`api/source?source=${encodeURIComponent(source)}`);
    const list = el("ul", "person-list");
    list.append(...found.map((person) => {
      const li = el("li");
      const link = el("a", "", nameOf(person));
      link.href = `#people/${encodeURIComponent(person.person_id)}`;
      li.append(link, el("small", "", `${person.company_name ? `${person.company_name}, ` : ""}first seen ${shortDay(person.first_seen)}`));
      return li;
    }));
    people.replaceChildren(el("h3", "", found.length ? `First came from here: ${format(found[0].total)} people, the newest ${found.length}` : "No contact first came from here"), list);
  });
}

for (const name of ["site", "days"]) trafficAt(name).addEventListener("change", loadTraffic);
todayPhone.addEventListener("change", drawTraffic);
onView("traffic", (source) => {
  const changed = source !== trafficOpen;
  trafficOpen = source;
  if (!traffic) return loadTraffic();
  if (!changed) return;
  drawTraffic();
  showSource();
});

// ---- Score ----
const scoreAt = (id) => document.getElementById(`score-${id}`);
const SCORE_MARKS = 100;
let scoreBoard = null;
let scoreOpen = "";

function scoreTry(title, small, hits, run, plain) {
  const each = Math.max(1, Math.ceil(run.top_rows / SCORE_MARKS));
  const row = el("div", plain ? "score-try is-plain" : "score-try");
  const name = el("div");
  name.append(el("b", "", title), el("small", "", each > 1 ? `${small} One mark is ${each} ${recipeOf(run.recipe).rows}.` : small));
  const marks = el("div", "score-marks");
  marks.setAttribute("aria-hidden", "true");
  marks.append(...Array.from({ length: Math.ceil(run.top_rows / each) }, (_, i) => el("i", i < Math.round(hits / each) ? "is-right" : "")));
  row.append(name, marks, el("strong", "", `${format(hits)} of ${format(run.top_rows)}`));
  return row;
}

function drawScore() {
  const { runs, people } = scoreBoard;
  const run = runs[0];
  for (const id of ["people-part", "runs-part"]) scoreAt(id).hidden = !run;
  if (!run) {
    scoreAt("title").textContent = "No score yet";
    scoreAt("why").textContent = "Until the scorer has run, Today lists contacts by a plain rule: a new contact who was seen on day one and not since.";
    return scoreAt("test").replaceChildren();
  }
  const recipe = recipeOf(run.recipe);
  scoreAt("title").textContent = recipe.question;
  scoreAt("why").replaceChildren(el("b", "", `${stateWords(run.state)}.`), ` ${run.note ?? ""}`);
  const tested = run.state !== "too_few" && run.top_rows;
  scoreAt("test").replaceChildren(...(tested ? [
    scoreTry("The score's best fifth", `Of ${format(run.test_rows)} ${recipe.rows} it had not seen, these came out on top.`, run.top_hits, run),
    scoreTry("The plain rule", `${plainWords(run.baseline_name)}, as many ${recipe.rows}.`, run.baseline_hits, run, true),
    scoreTry("Picked blindly", `${format(run.test_positive)} of all ${format(run.test_rows)} ${recipe.right}, so about this many.`, Math.round(run.top_rows * run.test_positive / run.test_rows), run, true),
  ] : []));

  scoreAt("people-part").hidden = !people.length;
  scoreAt("people-title").textContent = people.length ? `${format(people[0].total)} scored${people[0].total > people.length ? `, the highest ${people.length}` : ""}${run.state === "trial" ? ". On trial, so it does not order Today" : ""}` : "";
  const body = scoreAt("rows");
  rowsTable(body, people, [
    (p) => { const a = el("a", "", nameOf(p)); a.href = `#score/${encodeURIComponent(p.person_id)}`; return a; },
    "company_name", (p) => percent(p.score), (p) => reasonsOf(p.reasons)[0]?.text ?? "Nothing stands out", (p) => reasonsOf(p.reasons)[1]?.text ?? "", "job_title", (p) => plainWords(KINDS[p.email_kind] ?? p.email_kind), (p) => shortDay(p.created_at),
  ]);
  people.forEach((person, i) => {
    const row = body.rows[i];
    row.cells[2].classList.add("num");
    row.classList.add("clickable");
    row.setAttribute("aria-selected", String(person.person_id === scoreOpen));
    row.onclick = (event) => { if (!event.target.closest("a")) go("score", person.person_id); };
  });

  scoreAt("runs-title").textContent = `${plural(runs.length, "run")}, newest first`;
  const of = (hits, all) => (all ? `${format(hits)} of ${format(all)}` : "");
  rowsTable(scoreAt("runs"), runs, [
    (r) => longTime(r.scored_at), (r) => stateWords(r.state), (r) => of(r.top_hits, r.top_rows), (r) => of(r.baseline_hits, r.top_rows),
    (r) => (r.auc === null ? "" : `${percent(r.auc)} (${percent(r.auc_low)} to ${percent(r.auc_high)})`), (r) => of(r.train_positive, r.train_rows), (r) => of(r.test_positive, r.test_rows),
    (r) => recipeOf(r.recipe).question, (r) => (r.model_version ? `${r.model_name}, version ${r.model_version}` : ""),
  ]);
}

onView("score", (id) => {
  const changed = id !== scoreOpen;
  scoreOpen = id;
  if (scoreBoard) drawScore();
  else load(scoreAt("test"), async () => {
    scoreBoard = await getJSON("api/score");
    drawScore();
  }, 5);
  if (changed) showPerson(scoreAt("record"), id, { back: () => go("score") });
});
