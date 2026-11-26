import { api } from "../api.js";
import { h, pageHead, table, loading, errorBox, empty, fmtDate, idTag } from "../ui.js";
import { canWrite, newProduct, newBatch } from "../forms.js";

export async function products(el, rerender) {
  const head = (extra) => pageHead("Products", "What you make. Batches are registered against a product.", extra);
  const add = () => canWrite() && h("button", { class: "btn btn-primary", onclick: () => newProduct(rerender) }, "New product");
  el.replaceChildren(head(add()), loading());
  try {
    const list = await api.products();
    el.replaceChildren(head(add()), table(
      [
        { label: "SKU", render: (p) => h("strong", null, p.sku) },
        { label: "Name", render: (p) => h("div", null, p.name, p.description && h("div", { class: "muted small" }, p.description)) },
        { label: "Manufacturer", render: (p) => p.manufacturer || "—" },
        { label: "Added", render: (p) => fmtDate(p.created_at) },
        { label: "ID", render: (p) => idTag(p.id) },
        { label: "", render: (p) => canWrite() && h("button", { class: "btn btn-quiet", onclick: () => newBatch(null, { product_id: p.id }) }, "Register batch") },
      ],
      list.map((p) => ({ data: p })),
      { empty: empty("No products yet", "Add the first product you manufacture or distribute.", add()) }));
  } catch (e) { el.replaceChildren(head(add()), errorBox(e, rerender)); }
}
