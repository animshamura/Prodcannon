// Tiny DOM helpers. Everything goes through textContent, never innerHTML.
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  applyAttrs(el, attrs);
  append(el, kids);
  return el;
}
const SVG_NS = "http://www.w3.org/2000/svg";
export function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG_NS, tag);
  applyAttrs(el, attrs);
  append(el, kids);
  return el;
}
function applyAttrs(el, attrs) {
  if (!attrs) return;
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.setAttribute("class", v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
}
export const clear = (el) => { el.replaceChildren(); return el; };

// ---------- formatting ----------
const dt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const dOnly = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
export const fmtDateTime = (v) => (v ? dt.format(new Date(v)) : "—");
export const fmtDate = (v) => (v ? dOnly.format(new Date(v.length === 10 ? v + "T00:00:00" : v)) : "—");
export const fmtNum = (n) => new Intl.NumberFormat().format(n ?? 0);
export function relTime(v) {
  const sec = Math.round((new Date(v).getTime() - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const steps = [["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unit, n] of steps) if (Math.abs(sec) >= n) return rtf.format(Math.round(sec / n), unit);
  return "just now";
}
export const shortId = (id) => (id ? id.slice(0, 8) : "");

// ---------- small components ----------
export function chip(status) {
  const tone = {
    active: "ok", delivered: "ok", closed: "ok", low: "ok",
    draft: "idle", open: "warn", medium: "warn", quarantined: "warn", investigating: "warn", executing: "warn",
    dispatched: "info", expired: "idle", cancelled: "idle",
    recalled: "bad", high: "bad", critical: "bad",
  }[status] || "idle";
  return h("span", { class: `chip chip-${tone}` }, h("i"), status);
}

export function idTag(id) {
  if (!id) return "—";
  return h("button", {
    type: "button", class: "idtag", title: `${id} — click to copy`,
    onclick: async (e) => {
      try { await navigator.clipboard.writeText(id); toast("ID copied"); } catch { toast(id); }
      e.currentTarget.blur();
    },
  }, shortId(id));
}

export function empty(title, body, action) {
  return h("div", { class: "empty" }, h("h3", null, title), body && h("p", null, body), action);
}
export function loading(label = "Loading") {
  return h("div", { class: "loading", role: "status" }, h("span", { class: "spin" }), label);
}
export function errorBox(err, retry) {
  return h("div", { class: "banner banner-bad", role: "alert" },
    h("span", null, err.message || String(err)),
    retry && h("button", { class: "btn btn-quiet", onclick: retry }, "Try again"));
}
export function note(text) { return h("p", { class: "note" }, text); }

export function toast(message, kind = "ok") {
  const box = document.getElementById("toasts");
  const t = h("div", { class: `toast toast-${kind}` }, message);
  while (box.children.length >= 3) box.firstChild.remove();
  box.append(t);
  setTimeout(() => t.classList.add("out"), 3600);
  setTimeout(() => t.remove(), 4000);
}

// ---------- forms ----------
export function field(label, input, hint) {
  return h("label", { class: "field" }, h("span", { class: "field-label" }, label), input, hint && h("span", { class: "field-hint" }, hint));
}
export const input = (name, attrs = {}) => h("input", { name, autocomplete: "off", ...attrs });
export function select(name, options, { value, placeholder, required } = {}) {
  return h("select", { name, required },
    placeholder && h("option", { value: "" }, placeholder),
    options.map((o) => h("option", { value: o.value, selected: o.value === value }, o.label)));
}
export function segmented(name, options, value) {
  return h("div", { class: "seg", role: "radiogroup" }, options.map((o) =>
    h("label", { class: `seg-${o.tone || "plain"}` },
      h("input", { type: "radio", name, value: o.value, checked: o.value === value, required: true }),
      h("span", null, o.label))));
}

// Wires submit handling: disables the button, shows errors inline.
export function wireForm(form, handler, submitLabel) {
  const btn = form.querySelector('button[type="submit"]');
  const err = h("div", { class: "banner banner-bad", role: "alert", hidden: true });
  form.prepend(err);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    err.hidden = true;
    btn.disabled = true; btn.textContent = "Working…";
    try {
      await handler(Object.fromEntries(new FormData(form)), new FormData(form));
    } catch (ex) {
      err.textContent = ex.message || String(ex);
      err.hidden = false;
      err.scrollIntoView({ block: "nearest" });
    } finally {
      btn.disabled = false; btn.textContent = submitLabel;
    }
  });
  return form;
}

// ---------- drawer / dialog ----------
export function openDrawer(title, build, { size = "" } = {}) {
  const dlg = h("dialog", { class: `drawer ${size}`, "aria-label": title });
  const close = () => dlg.close();
  const head = h("header", null, h("h2", null, title), h("button", { class: "btn btn-quiet", type: "button", onclick: close, "aria-label": "Close" }, "Close"));
  dlg.append(head, h("div", { class: "drawer-body" }, build(close)));
  dlg.addEventListener("click", (e) => { if (e.target === dlg) close(); });
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  return close;
}

export function confirmDialog({ title, body, confirmLabel, tone = "primary" }) {
  return new Promise((resolve) => {
    let result = false;
    const dlg = h("dialog", { class: "confirm", "aria-label": title },
      h("h2", null, title), h("div", { class: "confirm-body" }, body),
      h("div", { class: "actions" },
        h("button", { class: "btn btn-quiet", type: "button", onclick: () => dlg.close() }, "Cancel"),
        h("button", { class: `btn btn-${tone}`, type: "button", onclick: () => { result = true; dlg.close(); } }, confirmLabel)));
    dlg.addEventListener("close", () => { dlg.remove(); resolve(result); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

export function pageHead(title, sub, ...actions) {
  return h("div", { class: "page-head" },
    h("div", null, h("h1", null, title), sub && h("p", { class: "sub" }, sub)),
    h("div", { class: "page-actions" }, actions));
}

export function table(cols, rows, { empty: emptyEl } = {}) {
  if (!rows.length) return emptyEl ?? empty("Nothing here yet");
  return h("div", { class: "table-wrap" }, h("table", null,
    h("thead", null, h("tr", null, cols.map((c) => h("th", { class: c.num ? "num" : "" }, c.label)))),
    h("tbody", null, rows.map((r) => h("tr", r.attrs, cols.map((c) => h("td", { class: c.num ? "num" : "", "data-label": c.label }, c.render(r.data))))))));
}
