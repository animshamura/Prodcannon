import { api } from "../api.js";
import { session } from "../store.js";
import { h, pageHead, table, loading, errorBox, empty, idTag, fmtDateTime, relTime, input, select } from "../ui.js";

const LABELS = {
  "product.created": "Product created",
  "batch.created": "Batch registered",
  "inventory.adjusted": "Stock adjusted",
  "recall.initiated": "Recall started",
};
export const actionLabel = (a) => LABELS[a] || a;

function detailText(a) {
  const m = a.metadata || {};
  if (a.action === "inventory.adjusted") return `${m.delta > 0 ? "+" : ""}${m.delta} units — ${m.reason}`;
  if (m.severity) return `Severity: ${m.severity}`;
  const keys = Object.keys(m);
  return keys.length ? keys.map((k) => `${k}: ${m[k]}`).join(", ") : "";
}

export async function audit(el, rerender) {
  const head = () => pageHead("Audit trail", "The latest 100 actions in your organization.", h("button", { class: "btn", onclick: rerender }, "Refresh"));
  el.replaceChildren(head(), loading());
  let list;
  try { list = await api.audit(); } catch (e) { el.replaceChildren(head(), errorBox(e, rerender)); return; }
  const me = session.get()?.userId;
  const results = h("div");
  const q = input("q", { type: "search", placeholder: "Search actions, IDs, reasons", "aria-label": "Search" });
  const kind = select("kind", [...new Set(list.map((a) => a.action))].map((a) => ({ value: a, label: actionLabel(a) })), { placeholder: "All actions" });
  const draw = () => {
    const needle = q.value.trim().toLowerCase();
    const rows = list.filter((a) => (!kind.value || a.action === kind.value) && (!needle || `${actionLabel(a.action)} ${a.resource_id} ${detailText(a)}`.toLowerCase().includes(needle)));
    results.replaceChildren(table([
      { label: "When", render: (a) => h("span", { title: fmtDateTime(a.created_at) }, relTime(a.created_at)) },
      { label: "Action", render: (a) => h("strong", null, actionLabel(a.action)) },
      { label: "Resource", render: (a) => h("span", null, a.resource_type, " ", a.resource_type === "batch" ? h("a", { href: `#/trace/${a.resource_id}` }, a.resource_id.slice(0, 8)) : idTag(a.resource_id)) },
      { label: "Detail", render: (a) => detailText(a) },
      { label: "By", render: (a) => (a.actor_id === me ? "You" : idTag(a.actor_id)) },
    ], rows.map((a) => ({ data: a })), { empty: empty(list.length ? "No matches" : "No activity yet", list.length ? "Try a different search or clear the filter." : "Actions appear here as your team works.") }));
  };
  q.addEventListener("input", draw); kind.addEventListener("change", draw);
  el.replaceChildren(head(), h("div", { class: "filters" }, q, kind), results);
  draw();
}
