// The skeleton's search field, never edited, as hops.js. A page that uses it imports it:
//   import { searchField } from "./search.js";
// It finds one of many names. It never takes a name the user did not mean, and what it says is always
// what the page shows. Its styles are the block .search in app.css.
//   const set = searchField(input, towns, (town) => load(box, () => show(town)));
// `items` is an array, or a function that gives it once it is loaded. onPick(item) runs when the user
// picks one, onPick(null) when they empty the field; set(item) puts a name in after a pick made
// elsewhere, such as on a map. Case, accents, punctuation and double spaces do not count.
// Enter takes the marked row, or the one item of exactly that name, else nothing: the field then says
// that it does not know the name and shows what comes close. Options:
//   name, detail: functions of an item, its name and a word on what it is ("Italy")
//   also: a function of an item, its other names (["Roma"])
//   more: async (text) => items from elsewhere, asked on Enter or by the last row, never at each key.
//     They stand under the list's own, and the user picks one. Without a list of the page's own, Enter
//     takes a sole find of exactly that name.
//   words: the field's own words, for a page in another language
const LETTERS = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };
const ROWS = 8;
const WORDS = {
  none: (text) => `No "${text}" here.`,
  near: (text) => `No "${text}" here. Close to it:`,
  further: (text) => `Search further for "${text}"`,
  searching: "Searching…",
  failed: "The search did not answer. Try again.",
};
const plain = (text) => String(text ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[ßæœøłđðþı]/g, (c) => LETTERS[c]).replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
let fields = 0;

// Whether two names are at most `most` letters apart: one added, left out, changed, or two swapped.
// It runs over a whole list at each key, so its three rows are made once.
let [last, row, next] = [0, 1, 2].map(() => new Uint16Array(64));
function close(a, b, most) {
  if (Math.abs(a.length - b.length) > most || b.length >= row.length) return false;
  for (let j = 0; j <= b.length; j += 1) row[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    let least = (next[0] = i);
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1];
      let apart = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) apart = Math.min(apart, last[j - 2] + 1);
      next[j] = apart;
      if (apart < least) least = apart;
    }
    if (least > most) return false;
    [last, row, next] = [row, next, last];
  }
  return row[b.length] <= most;
}

export function searchField(input, items, onPick, { name = (item) => item.name ?? item, detail = () => "", also = () => [], more, words } = {}) {
  const say = { ...WORDS, ...words };
  const id = `finds-${(fields += 1)}`;
  const box = make("div", "search");
  const note = make("p");
  const list = make("ul");
  const finds = make("div", "finds");
  const focused = document.activeElement === input;
  finds.append(note, list);
  input.replaceWith(box);
  box.append(input, finds);
  if (focused) input.focus();
  note.setAttribute("role", "status");
  list.setAttribute("role", "listbox");
  list.id = id;
  for (const [key, value] of Object.entries({ role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": id, autocomplete: "off" })) input.setAttribute(key, value);

  let picked = null;
  let rows = []; // what a click or Enter on each row does
  let marked = -1;
  let asked = 0; // the search elsewhere in charge: a later one, or any change of the text, ends it
  let from = null;
  let index = [];
  const named = (item) => ({ item, names: [name(item), ...also(item)].map(plain) });
  function own() {
    const now = (typeof items === "function" ? items() : items) ?? [];
    if (now !== from || now.length !== index.length) [from, index] = [now, now.map(named)];
    return index;
  }
  const exact = (among, text) => among.filter((it) => it.names.includes(text));

  function mark(to) {
    marked = to;
    [...list.children].forEach((row, i) => row.setAttribute("aria-selected", String(i === to)));
    if (to < 0) return input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-activedescendant", list.children[to].id);
    list.children[to].scrollIntoView({ block: "nearest" });
  }
  function show(text, entries) {
    note.textContent = text;
    rows = entries.map((entry) => entry.run);
    list.replaceChildren(...entries.map(({ label, kind = "", className = "" }, i) => {
      const row = make("li", className);
      row.setAttribute("role", "option");
      row.id = `${id}-${i}`;
      row.append(span("", label), " ", span("detail", kind));
      return row;
    }));
    input.setAttribute("aria-expanded", String(rows.length > 0));
    mark(-1);
  }
  const shut = () => show("", []);
  function take(item) {
    picked = item;
    asked += 1;
    input.value = name(item);
    shut();
    onPick(item);
  }
  const entry = ({ item }, className) => ({ label: name(item), kind: detail(item), className, run: () => take(item) });

  // The page's own names first, then what was found elsewhere, then the row that searches there.
  function suggest(elsewhere, state = "") {
    const typed = input.value.trim();
    const text = plain(typed);
    if (!text) return shut();
    const all = own();
    const same = exact(all, text);
    const begins = all.filter((it) => !same.includes(it) && it.names.some((n) => n.startsWith(text) || n.includes(` ${text}`)));
    begins.sort((a, b) => b.names.some((n) => n.startsWith(text)) - a.names.some((n) => n.startsWith(text)));
    const direct = [...same, ...begins].slice(0, ROWS);
    const most = text.length < 4 ? 0 : text.length < 8 ? 1 : 2;
    const near = most && !same.length && direct.length < ROWS
      ? all.filter((it) => !direct.includes(it) && it.names.some((n) => close(text, n, most))).slice(0, ROWS - direct.length) : [];
    const found = (elsewhere ?? []).slice(0, ROWS);
    const count = direct.length + near.length + found.length;
    const last = more && !elsewhere && state !== say.searching ? [{ label: say.further(typed), className: "further", run: further }] : [];
    show(state || (same.length || (begins.length && !elsewhere) ? "" : count ? say.near(typed) : say.none(typed)),
      [...direct, ...near].map((it) => entry(it)).concat(found.map((it) => entry(it, "elsewhere")), last));
  }
  async function further() {
    const text = plain(input.value);
    const mine = (asked += 1);
    suggest(null, say.searching);
    let found;
    try {
      found = ((await more(input.value.trim())) ?? []).map(named);
    } catch {
      if (mine === asked) suggest(null, say.failed);
      return;
    }
    if (mine !== asked) return; // the text has changed since, or something was picked
    if (!own().length && found.length === 1 && exact(found, text).length) return take(found[0].item);
    suggest(found);
  }
  function enter() {
    if (marked >= 0) return rows[marked]();
    const text = plain(input.value);
    if (!text) return;
    const same = exact(own(), text);
    if (same.length === 1) return take(same[0].item);
    if (more && !same.length) return further();
    suggest();
    if (!same.length) note.textContent = rows.length ? say.near(input.value.trim()) : say.none(input.value.trim());
  }

  input.addEventListener("input", () => {
    asked += 1;
    suggest();
    if (!input.value.trim() && picked !== null) {
      picked = null;
      onPick(null);
    }
  });
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const last = rows.length - 1;
    if (event.key === "Enter") enter();
    else if (event.key === "Escape" && (rows.length || note.textContent)) shut();
    else if (event.key === "ArrowDown") {
      if (rows.length) mark(marked === last ? -1 : marked + 1);
      else suggest();
    } else if (event.key === "ArrowUp" && rows.length) mark(marked < 0 ? last : marked - 1);
    else return;
    event.preventDefault();
  });
  // A press on a row keeps the field's focus: leaving the field would close the list under the pointer.
  finds.addEventListener("mousedown", (event) => event.preventDefault());
  list.addEventListener("click", (event) => rows[[...list.children].indexOf(event.target.closest("li"))]?.());
  input.addEventListener("blur", () => {
    asked += 1;
    input.value = picked === null ? "" : name(picked);
    shut();
  });
  return (item) => {
    asked += 1;
    picked = item ?? null;
    input.value = picked === null ? "" : name(picked);
    shut();
  };
}

function make(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

// What was typed and what came from elsewhere goes in as text, never as HTML.
function span(className, value) {
  const node = make("span", className);
  node.textContent = value;
  return node;
}
