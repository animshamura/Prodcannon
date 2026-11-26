import { api } from "../api.js";
import { registry, session } from "../store.js";
import { h, pageHead, chip, idTag, loading, errorBox, relTime, empty } from "../ui.js";
import { actionLabel } from "./audit.js";
import { canRecall, canWrite, startRecall, newProduct } from "../forms.js";

export async function overview(el, rerender) {
  const s = session.get();
  el.replaceChildren(pageHead(`Good ${greeting()}`, `Operations for ${s.org || s.slug}.`), loading());
  let recalls, audit, products;
  try { [recalls, audit, products] = await Promise.all([api.recalls(), api.audit(), api.products()]); }
  catch (e) { el.replaceChildren(pageHead("Overview"), errorBox(e, rerender)); return; }

  const open = recalls.filter((r) => r.status !== "closed");
  const reg = registry.all();
  const drafts = reg.shipments.filter((x) => x.status === "draft");
  const recalledBatches = reg.batches.filter((b) => b.status === "recalled");

  const watch = open.length
    ? h("section", { class: "watch hot" },
      h("h2", null, open.length === 1 ? "1 recall in progress" : `${open.length} recalls in progress`),
      h("ul", { class: "watch-list" }, open.slice(0, 5).map((r) => h("li", null,
        chip(r.severity), h("a", { href: "#/recalls" }, h("strong", null, r.recall_number), ` ${r.title}`), h("span", { class: "muted" }, relTime(r.created_at))))))
    : h("section", { class: "watch calm" }, h("h2", null, "No open recalls"),
      h("p", null, "Every batch you track is clear. If a quality problem surfaces, start a recall from the Recalls page and the affected batches are blocked right away."),
      canRecall() && h("button", { class: "btn btn-quiet", onclick: () => startRecall(rerender) }, "Start a recall"));

  const facts = h("dl", { class: "facts" },
    fact(products.length, "products"),
    fact(reg.batches.length, "batches tracked here"),
    fact(drafts.length, drafts.length === 1 ? "draft shipment waiting" : "draft shipments waiting", drafts.length ? "#/shipments" : null),
    fact(recalledBatches.length, recalledBatches.length === 1 ? "recalled batch" : "recalled batches", recalledBatches.length ? "#/batches" : null));

  const activity = audit.length
    ? h("ol", { class: "timeline" }, audit.slice(0, 8).map((a) => h("li", null,
      h("span", { class: "tl-what" }, actionLabel(a.action)),
      h("span", { class: "tl-id" }, a.resource_type, " ", idTag(a.resource_id)),
      h("span", { class: "muted" }, relTime(a.created_at)))))
    : empty("No activity yet", "Create a product to get started.", canWrite() && h("button", { class: "btn btn-primary", onclick: () => newProduct(rerender) }, "New product"));

  el.replaceChildren(pageHead(`Good ${greeting()}`, `Operations for ${s.org || s.slug}.`), watch, facts,
    h("section", { class: "block" }, h("div", { class: "block-head" }, h("h2", null, "Recent activity"), h("a", { href: "#/audit" }, "Full audit trail")), activity));
}

const fact = (n, label, href) => h("div", null, h("dt", null, href ? h("a", { href }, String(n)) : String(n)), h("dd", null, label));
const greeting = () => { const hr = new Date().getHours(); return hr < 12 ? "morning" : hr < 18 ? "afternoon" : "evening"; };
