import { session } from "./store.js";
import { h, clear, toast } from "./ui.js";
import { renderAuth, brandMark } from "./views/auth.js";
import { overview } from "./views/overview.js";
import { products } from "./views/products.js";
import { batches } from "./views/batches.js";
import { warehouses } from "./views/warehouses.js";
import { shipments } from "./views/shipments.js";
import { trace } from "./views/trace.js";
import { recalls } from "./views/recalls.js";
import { audit } from "./views/audit.js";

const root = document.getElementById("app");

const NAV = [
  { path: "overview", label: "Overview", view: overview },
  { path: "products", label: "Products", view: products },
  { path: "batches", label: "Batches", view: batches },
  { path: "warehouses", label: "Warehouses", view: warehouses },
  { path: "shipments", label: "Shipments", view: shipments },
  { path: "trace", label: "Trace", view: trace },
  { path: "recalls", label: "Recalls", view: recalls },
  { path: "audit", label: "Audit trail", view: audit },
];

let notice = "";

function showAuth() {
  renderAuth(root, { notice, onSignedIn: () => { notice = ""; location.hash = "#/overview"; boot(); } });
}

function signOut(message) {
  session.clear();
  notice = message || "";
  history.replaceState(null, "", "#/login");
  showAuth();
}

function shell() {
  const s = session.get();
  const main = h("main", { id: "main", tabindex: "-1" });
  const nav = h("nav", { "aria-label": "Main" }, NAV.map((n) => h("a", { href: `#/${n.path}`, "data-path": n.path }, n.label)));
  root.replaceChildren(
    h("a", { class: "skip", href: "#main" }, "Skip to content"),
    h("div", { class: "shell" },
      h("aside", { class: "side" },
        h("div", { class: "brand" }, brandMark(), "ProdCannon"),
        nav,
        h("div", { class: "who" },
          h("div", { class: "who-org" }, s.org || s.slug),
          h("div", { class: "who-line" }, s.email, " · ", s.role),
          h("button", { class: "btn btn-quiet on-dark", onclick: () => signOut() }, "Sign out"))),
      main));
  return main;
}

let main = null;
async function route() {
  if (!session.get()) return showAuth();
  if (!main || !main.isConnected) main = shell();
  const [, path = "overview", arg] = location.hash.split("/");
  const entry = NAV.find((n) => n.path === path) || NAV[0];
  document.querySelectorAll(".side nav a").forEach((a) => a.toggleAttribute("aria-current", a.dataset.path === entry.path));
  document.title = `${entry.label} · ProdCannon`;
  const rerender = () => route();
  clear(main);
  try { await entry.view(main, rerender, arg); } catch (e) { main.replaceChildren(h("div", { class: "banner banner-bad" }, e.message)); }
  window.scrollTo(0, 0);
}

function boot() { main = null; route(); }

window.addEventListener("hashchange", route);
window.addEventListener("session-expired", () => { if (session.get()) signOut("Your session expired. Sign in again to continue."); });
window.addEventListener("unhandledrejection", (e) => toast(e.reason?.message || "Something went wrong.", "bad"));
boot();
