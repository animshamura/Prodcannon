// Create/adjust flows shared by several pages. Each opens a drawer and calls back on success.
import { api } from "./api.js";
import { registry, session } from "./store.js";
import { h, field, input, select, segmented, wireForm, openDrawer, toast, note } from "./ui.js";

export const canWrite = () => session.get()?.role !== "viewer";
export const canRecall = () => ["owner", "admin", "manager"].includes(session.get()?.role);

const submit = (label) => h("div", { class: "actions" }, h("button", { class: "btn btn-primary", type: "submit" }, label));

export function newProduct(done) {
  openDrawer("New product", (close) => wireForm(h("form", { class: "form" },
    field("SKU", input("sku", { required: true, placeholder: "MILK-1L" }), "Unique within your organization."),
    field("Name", input("name", { required: true, placeholder: "Fresh Milk 1L" })),
    field("Manufacturer", input("manufacturer", { placeholder: "Northstar Foods" })),
    field("Description", h("textarea", { name: "description", rows: 3 })),
    submit("Create product")), async (v) => {
      await api.createProduct({ sku: v.sku.trim(), name: v.name.trim(), manufacturer: v.manufacturer.trim(), description: v.description.trim() });
      toast("Product created"); close(); done?.();
    }, "Create product"));
}

export function newBatch(done, preset = {}) {
  openDrawer("Register batch", (close) => {
    const body = h("div", null, h("p", { class: "note" }, "Loading products…"));
    api.products().then((products) => {
      if (!products.length) { body.replaceChildren(note("Create a product first — every batch belongs to one.")); return; }
      body.replaceChildren(wireForm(h("form", { class: "form" },
        field("Product", select("product_id", products.map((p) => ({ value: p.id, label: `${p.sku} — ${p.name}` })), { value: preset.product_id, required: true })),
        field("Batch code", input("batch_code", { required: true, placeholder: "BATCH-2026-001" }), "Printed on the pack. Unique within your organization."),
        h("div", { class: "row2" },
          field("Manufactured", input("manufactured_at", { type: "date" })),
          field("Expires", input("expires_at", { type: "date" }))),
        field("Quantity produced", input("quantity_produced", { type: "number", min: 0, step: 1, required: true, value: preset.qty ?? "" })),
        submit("Register batch")), async (v) => {
          const p = products.find((x) => x.id === v.product_id);
          const qty = Number(v.quantity_produced);
          const res = await api.createBatch({ product_id: v.product_id, batch_code: v.batch_code.trim(), manufactured_at: v.manufactured_at, expires_at: v.expires_at, quantity_produced: qty });
          registry.upsert("batches", { id: res.id, code: v.batch_code.trim(), product_id: p.id, sku: p.sku, product: p.name, status: "active", produced: qty, mfg: v.manufactured_at, exp: v.expires_at });
          toast("Batch registered"); close(); done?.(res.id);
        }, "Register batch"));
    }).catch((e) => body.replaceChildren(h("div", { class: "banner banner-bad" }, e.message)));
    return body;
  });
}

export function newWarehouse(done) {
  openDrawer("New warehouse", (close) => wireForm(h("form", { class: "form" },
    field("Name", input("name", { required: true, placeholder: "Dhaka Central DC" })),
    field("Location", input("location", { placeholder: "Tejgaon, Dhaka" })),
    submit("Create warehouse")), async (v) => {
      const res = await api.createWarehouse({ name: v.name.trim(), location: v.location.trim() });
      registry.upsert("warehouses", { id: res.id, name: v.name.trim(), location: v.location.trim() });
      toast("Warehouse created"); close(); done?.();
    }, "Create warehouse"));
}

export function adjustStock(done, preset = {}) {
  const batches = registry.list("batches"), warehouses = registry.list("warehouses");
  openDrawer("Adjust stock", (close) => {
    if (!batches.length || !warehouses.length) return note("You need at least one batch and one warehouse first.");
    return wireForm(h("form", { class: "form" },
      field("Batch", select("batch_id", batches.map((b) => ({ value: b.id, label: `${b.code} — ${b.sku}${b.status !== "active" ? ` (${b.status})` : ""}` })), { value: preset.batch_id, required: true })),
      field("Warehouse", select("warehouse_id", warehouses.map((w) => ({ value: w.id, label: w.name })), { value: preset.warehouse_id, required: true })),
      field("Change", segmented("dir", [{ value: "add", label: "Add stock", tone: "ok" }, { value: "remove", label: "Remove stock", tone: "bad" }], "add")),
      field("Units", input("units", { type: "number", min: 1, step: 1, required: true })),
      field("Reason", input("reason", { required: true, placeholder: "Received from production line" }), "Recorded in the audit trail."),
      submit("Save adjustment")), async (v) => {
        const units = Math.abs(Number(v.units));
        await api.adjustInventory({ batch_id: v.batch_id, warehouse_id: v.warehouse_id, delta: v.dir === "remove" ? -units : units, reason: v.reason.trim() });
        toast(`${v.dir === "remove" ? "Removed" : "Added"} ${units} units`); close(); done?.();
      }, "Save adjustment");
  });
}

export function newShipment(done) {
  const batches = registry.list("batches").filter((b) => b.status === "active"), warehouses = registry.list("warehouses");
  openDrawer("New shipment", (close) => {
    if (!batches.length || !warehouses.length) return note("A shipment needs an active batch and a warehouse to ship from.");
    const items = h("div", { class: "items" });
    const addRow = () => {
      const row = h("div", { class: "item-row" },
        select("item_batch", batches.map((b) => ({ value: b.id, label: `${b.code} — ${b.sku}` })), { required: true }),
        input("item_qty", { type: "number", min: 1, step: 1, required: true, placeholder: "Units", "aria-label": "Units" }),
        h("button", { type: "button", class: "btn btn-quiet", onclick: () => { if (items.children.length > 1) row.remove(); } }, "Remove"));
      items.append(row);
    };
    addRow();
    const form = wireForm(h("form", { class: "form" },
      field("Reference", input("reference", { required: true, placeholder: "SHP-1042" }), "Unique within your organization."),
      field("Ship from", select("origin", warehouses.map((w) => ({ value: w.id, label: w.name })), { required: true })),
      field("Destination", input("destination", { required: true, placeholder: "Chattogram Retail Hub" })),
      h("div", { class: "field" }, h("span", { class: "field-label" }, "Items"), items,
        h("button", { type: "button", class: "btn btn-quiet add-row", onclick: addRow }, "Add another batch")),
      submit("Create draft shipment")), async (v, fd) => {
        const ids = fd.getAll("item_batch"), qtys = fd.getAll("item_qty");
        const lines = ids.map((id, i) => ({ batch_id: id, quantity: Number(qtys[i]) }));
        const res = await api.createShipment({ reference: v.reference.trim(), origin_warehouse_id: v.origin, destination: v.destination.trim(), items: lines });
        registry.upsert("shipments", {
          id: res.id, reference: v.reference.trim(), origin_id: v.origin, origin: warehouses.find((w) => w.id === v.origin)?.name, destination: v.destination.trim(), status: "draft",
          items: lines.map((l) => ({ ...l, code: batches.find((b) => b.id === l.batch_id)?.code })), created: new Date().toISOString(),
        });
        toast("Draft shipment created"); close(); done?.();
      }, "Create draft shipment");
    return form;
  });
}

export function startRecall(done, preset = {}) {
  const batches = registry.list("batches").filter((b) => b.status !== "recalled");
  openDrawer("Start a recall", (close) => wireForm(h("form", { class: "form" },
    h("div", { class: "row2" },
      field("Recall number", input("recall_number", { required: true, placeholder: "RCL-2026-001" })),
      field("Severity", segmented("severity", [
        { value: "low", label: "Low", tone: "ok" }, { value: "medium", label: "Medium", tone: "warn" },
        { value: "high", label: "High", tone: "bad" }, { value: "critical", label: "Critical", tone: "bad" }], "high"))),
    field("Title", input("title", { required: true, placeholder: "Potential contamination" })),
    field("Reason", h("textarea", { name: "reason", rows: 3, required: true, placeholder: "Quality test failure on line 2" })),
    h("div", { class: "field" }, h("span", { class: "field-label" }, "Batches to recall"),
      batches.length
        ? h("div", { class: "checks" }, batches.map((b) => h("label", { class: "check" },
          h("input", { type: "checkbox", name: "batch", value: b.id, checked: b.id === preset.batch_id }),
          h("span", null, h("strong", null, b.code), ` ${b.sku}`))))
        : note("No known batches in this browser. Paste batch IDs below."),
      input("extra", { placeholder: "More batch IDs, separated by commas" })),
    h("div", { class: "banner banner-warn" }, "Selected batches are marked recalled immediately and can no longer be shipped or adjusted. This can't be undone from here."),
    h("div", { class: "actions" }, h("button", { class: "btn btn-danger", type: "submit" }, "Start recall"))), async (v, fd) => {
      const ids = [...fd.getAll("batch"), ...v.extra.split(/[\s,]+/).filter(Boolean)];
      if (!ids.length) throw new Error("Pick at least one batch to recall.");
      const res = await api.createRecall({ recall_number: v.recall_number.trim(), title: v.title.trim(), reason: v.reason.trim(), severity: v.severity, batch_ids: [...new Set(ids)] });
      ids.forEach((id) => registry.patch("batches", id, { status: "recalled" }));
      toast("Recall started"); close(); done?.(res.id);
    }, "Start recall"), { size: "wide" });
}
