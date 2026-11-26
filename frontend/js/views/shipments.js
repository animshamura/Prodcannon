import { api } from "../api.js";
import { registry } from "../store.js";
import { h, pageHead, table, chip, idTag, empty, fmtNum, fmtDateTime, toast, confirmDialog, note } from "../ui.js";
import { canWrite, newShipment } from "../forms.js";

export function shipments(el, rerender) {
  const list = registry.list("shipments");
  const add = () => canWrite() && h("button", { class: "btn btn-primary", onclick: () => newShipment(rerender) }, "New shipment");

  async function dispatch(sh) {
    const units = sh.items.reduce((n, i) => n + i.quantity, 0);
    const ok = await confirmDialog({
      title: `Dispatch ${sh.reference}?`, confirmLabel: "Dispatch shipment",
      body: h("p", null, `This removes ${fmtNum(units)} units from stock at ${sh.origin || "the origin warehouse"} and sends them to ${sh.destination}. If any batch is short, nothing is dispatched.`),
    });
    if (!ok) return;
    try {
      await api.dispatchShipment(sh.id);
      registry.patch("shipments", sh.id, { status: "dispatched", dispatched: new Date().toISOString() });
      toast(`${sh.reference} dispatched`);
    } catch (e) { toast(e.message, "bad"); }
    rerender();
  }

  el.replaceChildren(
    pageHead("Shipments", "Draft, then dispatch. Dispatch takes stock out atomically.", add()),
    note("The API can't list shipments yet, so this page shows shipments created in this browser. Use Trace to see every shipment that carried a batch."),
    table([
      { label: "Reference", render: (x) => h("strong", null, x.reference) },
      { label: "From", render: (x) => x.origin || "—" },
      { label: "To", render: (x) => x.destination },
      { label: "Items", render: (x) => h("div", null, x.items.map((i) => h("div", { class: "small" }, `${fmtNum(i.quantity)} × `, h("a", { href: `#/trace/${i.batch_id}` }, i.code || "batch")))) },
      { label: "Status", render: (x) => chip(x.status) },
      { label: "Created", render: (x) => fmtDateTime(x.created) },
      { label: "ID", render: (x) => idTag(x.id) },
      { label: "", render: (x) => canWrite() && x.status === "draft" && h("button", { class: "btn btn-primary", onclick: () => dispatch(x) }, "Dispatch") },
    ], list.map((x) => ({ data: x })), { empty: empty("No shipments yet", "Create a draft shipment from a warehouse that has stock.", add()) }));
}
