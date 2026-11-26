import { api } from "../api.js";
import { h, pageHead, table, chip, idTag, loading, errorBox, empty, fmtDateTime, openDrawer } from "../ui.js";
import { canRecall, startRecall } from "../forms.js";

export async function recalls(el, rerender) {
  const add = () => canRecall() && h("button", { class: "btn btn-danger", onclick: () => startRecall(rerender) }, "Start a recall");
  const head = () => pageHead("Recalls", "Every recall, newest first.", add());
  el.replaceChildren(head(), loading());
  try {
    const list = await api.recalls();
    el.replaceChildren(head(), table([
      { label: "Number", render: (r) => h("button", { class: "linklike strong", onclick: () => detail(r) }, r.recall_number) },
      { label: "Title", render: (r) => r.title },
      { label: "Severity", render: (r) => chip(r.severity) },
      { label: "Status", render: (r) => chip(r.status) },
      { label: "Started", render: (r) => fmtDateTime(r.created_at) },
    ], list.map((r) => ({ data: r })), { empty: empty("No recalls", "Good news. Recalls you start will be listed here.", add()) }));
  } catch (e) { el.replaceChildren(head(), errorBox(e, rerender)); }
}

function detail(r) {
  openDrawer(`Recall ${r.recall_number}`, () => h("div", { class: "detail" },
    h("div", { class: "detail-chips" }, chip(r.severity), chip(r.status)),
    h("h3", null, r.title),
    h("dl", { class: "kv" }, h("dt", null, "Reason"), h("dd", null, r.reason), h("dt", null, "Started"), h("dd", null, fmtDateTime(r.created_at)), h("dt", null, "ID"), h("dd", null, idTag(r.id)))));
}
