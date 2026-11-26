import { registry } from "../store.js";
import { h, pageHead, table, chip, idTag, empty, fmtDate, fmtNum, note } from "../ui.js";
import { canWrite, canRecall, newBatch, adjustStock, startRecall } from "../forms.js";

export function batches(el, rerender) {
  const list = registry.list("batches");
  const add = () => canWrite() && h("button", { class: "btn btn-primary", onclick: () => newBatch(rerender) }, "Register batch");
  el.replaceChildren(
    pageHead("Batches", "Production lots you can trace, stock and recall.", add()),
    note("The API can't list batches yet, so this page shows batches registered or traced from this browser. Trace any batch by ID to add it."),
    table([
      { label: "Batch", render: (b) => h("a", { href: `#/trace/${b.id}`, class: "strong" }, b.code) },
      { label: "Product", render: (b) => `${b.sku}${b.product ? ` — ${b.product}` : ""}` },
      { label: "Produced", num: true, render: (b) => (b.produced != null ? fmtNum(b.produced) : "—") },
      { label: "Expires", render: (b) => fmtDate(b.exp) },
      { label: "Status", render: (b) => chip(b.status) },
      { label: "ID", render: (b) => idTag(b.id) },
      { label: "", render: (b) => h("div", { class: "row-actions" },
        h("a", { class: "btn btn-quiet", href: `#/trace/${b.id}` }, "Trace"),
        canWrite() && b.status === "active" && h("button", { class: "btn btn-quiet", onclick: () => adjustStock(rerender, { batch_id: b.id }) }, "Adjust stock"),
        canRecall() && b.status !== "recalled" && h("button", { class: "btn btn-quiet danger", onclick: () => startRecall(rerender, { batch_id: b.id }) }, "Recall")) },
    ], list.map((b) => ({ data: b })), { empty: empty("No batches yet", "Register a batch, or trace one by ID.", add()) }));
}
