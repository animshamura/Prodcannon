import { api } from "../api.js";
import { registry } from "../store.js";
import { h, s, pageHead, table, chip, idTag, loading, errorBox, empty, fmtNum, fmtDate, fmtDateTime, input } from "../ui.js";
import { canRecall, startRecall } from "../forms.js";

const LEFT = new Set(["dispatched", "delivered"]);   // shipments whose units physically left
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export async function trace(el, rerender, id) {
  const known = registry.list("batches");
  const picker = h("form", { class: "trace-form", onsubmit: (e) => { e.preventDefault(); const v = box.value.trim(); if (v) location.hash = `#/trace/${v}`; } });
  const box = input("id", { placeholder: "Paste a batch ID", value: id || "", "aria-label": "Batch ID", spellcheck: "false" });
  picker.append(box, h("button", { class: "btn btn-primary", type: "submit" }, "Trace batch"));
  if (known.length) picker.append(h("select", { "aria-label": "Pick a known batch", onchange: (e) => { if (e.target.value) location.hash = `#/trace/${e.target.value}`; } },
    h("option", { value: "" }, "…or pick a known batch"), known.map((b) => h("option", { value: b.id, selected: b.id === id }, `${b.code} — ${b.sku}`))));
  const head = pageHead("Trace", "Follow a batch from production to every destination it reached.");
  if (!id) { el.replaceChildren(head, picker, empty("Pick a batch to trace", "You'll see every shipment that carried it and how many units left your warehouses.")); return; }
  if (!isUuid(id)) { el.replaceChildren(head, picker, errorBox(new Error("That doesn't look like a batch ID. Batch IDs are UUIDs, like 3f2b8c1e-…."))); return; }

  el.replaceChildren(head, picker, loading("Tracing batch"));
  let t;
  try { t = await api.traceBatch(id); } catch (e) { el.replaceChildren(head, picker, errorBox(e, rerender)); return; }
  const prev = registry.find("batches", id) || {};
  registry.upsert("batches", { ...prev, id, code: t.batch_code, sku: t.sku, product: t.product, status: t.status, produced: t.quantity_produced });

  const out = t.shipments.filter((x) => LEFT.has(x.status));
  const units = out.reduce((n, x) => n + x.quantity, 0);
  const dests = [...new Set(out.map((x) => x.destination))];
  const recalled = t.status === "recalled";

  const banner = recalled
    ? h("div", { class: "exposure hot" }, h("strong", null, `${fmtNum(units)} units left your warehouses`), ` in ${out.length} shipment${out.length === 1 ? "" : "s"} to ${dests.length} destination${dests.length === 1 ? "" : "s"}. These need to be pulled back.`,
      dests.length > 0 && h("ul", null, dests.map((d) => h("li", null, d))))
    : h("div", { class: "exposure" }, h("strong", null, `${fmtNum(units)} units shipped`), ` in ${out.length} shipment${out.length === 1 ? "" : "s"} to ${dests.length} destination${dests.length === 1 ? "" : "s"}.`);

  el.replaceChildren(head, picker,
    h("section", { class: "trace-head" },
      h("div", null, h("h2", null, t.batch_code), h("p", { class: "muted" }, `${t.sku} — ${t.product}`)),
      h("div", { class: "trace-meta" }, chip(t.status), h("span", null, `${fmtNum(t.quantity_produced)} produced`), idTag(id),
        canRecall() && t.status !== "recalled" && h("button", { class: "btn btn-danger", onclick: () => startRecall(rerender, { batch_id: id }) }, "Recall this batch"))),
    banner,
    t.shipments.length ? lineage(t, recalled) : empty("Not shipped yet", "No shipment includes this batch. If it's recalled, nothing has left your warehouses."),
    t.shipments.length ? table([
      { label: "Shipment", render: (x) => h("strong", null, x.reference) },
      { label: "Destination", render: (x) => x.destination },
      { label: "Units", num: true, render: (x) => fmtNum(x.quantity) },
      { label: "Status", render: (x) => chip(x.status) },
      { label: "Created", render: (x) => fmtDateTime(x.created_at) },
    ], t.shipments.map((x) => ({ data: x }))) : "");
}

// Batch → shipments → destinations, drawn as one SVG so it scales and prints.
function lineage(t, recalled) {
  const ROW = 74, W = 960, PAD = 28;
  const dests = [...new Set(t.shipments.map((x) => x.destination))];
  const rows = Math.max(t.shipments.length, dests.length);
  const H = rows * ROW + PAD * 2;
  const cy = (i, n) => PAD + (H - PAD * 2) / n * (i + 0.5);
  const bx = 0, bw = 210, sx = 330, sw = 250, dx = 710, dw = 250;
  const batchY = H / 2;
  const svg = s("svg", { class: "lineage", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Lineage of batch ${t.batch_code}: ${t.shipments.length} shipments to ${dests.length} destinations` });
  const link = (x1, y1, x2, y2, hot, dashed) =>
    s("path", { d: `M${x1} ${y1} C${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}`, class: `lk${hot ? " hot" : ""}${dashed ? " dashed" : ""}` });
  const node = (x, y, w, title, sub, cls) => s("g", { class: `nd ${cls || ""}`, transform: `translate(${x} ${y - 25})` },
    s("rect", { width: w, height: 50, rx: 6 }),
    s("text", { x: 14, y: 21, class: "t1" }, clip(title, 26)), s("text", { x: 14, y: 39, class: "t2" }, clip(sub, 34)));

  const links = s("g"), nodes = s("g");
  t.shipments.forEach((x, i) => {
    const y = cy(i, t.shipments.length), left = LEFT.has(x.status), hot = recalled && left, dashed = !left;
    const dy = cy(dests.indexOf(x.destination), dests.length);
    links.append(link(bx + bw, batchY, sx, y, hot, dashed), link(sx + sw, y, dx, dy, hot, dashed));
    nodes.append(node(sx, y, sw, x.reference, `${fmtNum(x.quantity)} units · ${x.status}`, `${hot ? "hot" : ""} ${dashed ? "idle" : ""}`));
  });
  dests.forEach((d, i) => {
    const reached = t.shipments.some((x) => x.destination === d && LEFT.has(x.status));
    nodes.append(node(dx, cy(i, dests.length), dw, d, reached ? "received stock" : "draft only", `${recalled && reached ? "hot" : ""} ${reached ? "" : "idle"}`));
  });
  nodes.append(node(bx, batchY, bw, t.batch_code, `${t.sku} · ${t.status}`, recalled ? "hot origin" : "origin"));
  svg.append(links, nodes);
  return h("div", { class: "lineage-wrap" }, svg);
}
const clip = (v, n) => (v.length > n ? v.slice(0, n - 1) + "…" : v);
