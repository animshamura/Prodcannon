import { registry } from "../store.js";
import { h, pageHead, table, idTag, empty, note } from "../ui.js";
import { canWrite, newWarehouse, adjustStock } from "../forms.js";

export function warehouses(el, rerender) {
  const list = registry.list("warehouses");
  const add = () => canWrite() && h("button", { class: "btn btn-primary", onclick: () => newWarehouse(rerender) }, "New warehouse");
  el.replaceChildren(
    pageHead("Warehouses", "Where stock sits before it ships.", canWrite() && list.length && h("button", { class: "btn", onclick: () => adjustStock(rerender) }, "Adjust stock"), add()),
    note("Stock levels aren't readable through the API yet. Adjustments you make appear in the audit trail."),
    table([
      { label: "Name", render: (w) => h("strong", null, w.name) },
      { label: "Location", render: (w) => w.location || "—" },
      { label: "ID", render: (w) => idTag(w.id) },
      { label: "", render: (w) => canWrite() && h("button", { class: "btn btn-quiet", onclick: () => adjustStock(rerender, { warehouse_id: w.id }) }, "Adjust stock") },
    ], list.map((w) => ({ data: w })), { empty: empty("No warehouses yet", "Create a warehouse before adding stock.", add()) }));
}
