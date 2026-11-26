// In-memory stand-in for the ProdCannon Go API, mirroring its routes, validation and error messages.
// For trying the UI without Docker:  node dev/mock-api.mjs   (listens on :8080)
import http from "node:http";
import crypto from "node:crypto";

const uuid = () => crypto.randomUUID();
const db = { tenants: [], users: [], products: [], batches: [], warehouses: [], inventory: [], shipments: [], items: [], recalls: [], audit: [] };
const tokens = new Map();
const send = (res, code, body) => { res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); };
const fail = (res, code, error) => send(res, code, { error });
const read = (req) => new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { try { r(JSON.parse(b || "{}")); } catch { r(null); } }); });
const now = () => new Date().toISOString();

function issue(user) {
  const t = crypto.randomBytes(16).toString("hex");
  tokens.set(t, { sub: user.id, tid: user.tenant_id, role: user.role, exp: Date.now() + 15 * 60_000 });
  return t;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x"), p = url.pathname, m = req.method;
  if (p === "/healthz") return send(res, 200, { status: "ok", service: "prodcannon-api" });
  if (m === "POST" && p === "/v1/auth/register") {
    const b = await read(req);
    if (!b) return fail(res, 400, "invalid JSON");
    const email = (b.email || "").trim().toLowerCase();
    if (!b.organization || !/^[a-z0-9][a-z0-9-]{2,39}$/.test(b.slug || "") || !email.includes("@") || (b.password || "").length < 12 || !b.name)
      return fail(res, 400, "organization, valid slug, name, email and password (12+ chars) are required");
    if (db.tenants.some((t) => t.slug === b.slug)) return fail(res, 409, "organization slug already exists");
    const tenant = { id: uuid(), slug: b.slug, name: b.organization };
    const user = { id: uuid(), tenant_id: tenant.id, email, password: b.password, role: "owner" };
    db.tenants.push(tenant); db.users.push(user);
    return send(res, 201, { access_token: issue(user), token_type: "Bearer", expires_in: 900, tenant_id: tenant.id, user_id: user.id });
  }
  if (m === "POST" && p === "/v1/auth/login") {
    const b = await read(req);
    const t = db.tenants.find((x) => x.slug === b?.tenant_slug);
    const u = t && db.users.find((x) => x.tenant_id === t.id && x.email === (b.email || "").trim().toLowerCase() && x.password === b.password);
    if (!u) return fail(res, 401, "invalid credentials");
    return send(res, 200, { access_token: issue(u), token_type: "Bearer", expires_in: 900 });
  }
  if (!p.startsWith("/v1/")) return fail(res, 404, "route not found");

  const raw = (req.headers.authorization || "").replace(/^Bearer /, "");
  if (!raw) return fail(res, 401, "bearer token required");
  const tok = tokens.get(raw);
  if (!tok || tok.exp < Date.now()) return fail(res, 401, "invalid or expired token");
  const T = tok.tid, role = tok.role;
  if (m !== "GET" && role === "viewer") return fail(res, 403, "viewer role is read-only");
  const aud = (action, type, id, meta = {}) => db.audit.push({ id: uuid(), tenant_id: T, actor_id: tok.sub, action, resource_type: type, resource_id: id, metadata: meta, created_at: now() });
  const mine = (k) => db[k].filter((x) => x.tenant_id === T);
  const b = m === "POST" ? await read(req) : null;
  if (m === "POST" && b === null) return fail(res, 400, "invalid JSON");

  if (p === "/v1/me" && m === "GET") return send(res, 200, { UserID: tok.sub, TenantID: T, Role: role });
  if (p === "/v1/products" && m === "GET") return send(res, 200, mine("products").slice().reverse().map(({ tenant_id, ...x }) => x));
  if (p === "/v1/products" && m === "POST") {
    if (!b.sku || !b.name) return fail(res, 400, "sku and name are required");
    if (mine("products").some((x) => x.sku === b.sku)) return fail(res, 409, "SKU already exists or product is invalid");
    const x = { id: uuid(), tenant_id: T, sku: b.sku, name: b.name, description: b.description || "", manufacturer: b.manufacturer || "", created_at: now() };
    db.products.push(x); aud("product.created", "product", x.id); return send(res, 201, { id: x.id });
  }
  if (p === "/v1/batches" && m === "POST") {
    if (!b.product_id || !b.batch_code || !(b.quantity_produced >= 0)) return fail(res, 400, "product_id, batch_code and non-negative quantity_produced are required");
    if (!mine("products").some((x) => x.id === b.product_id) || mine("batches").some((x) => x.batch_code === b.batch_code)) return fail(res, 400, "product not found in this organization or invalid batch");
    const x = { id: uuid(), tenant_id: T, product_id: b.product_id, batch_code: b.batch_code, quantity_produced: b.quantity_produced, status: "active" };
    db.batches.push(x); aud("batch.created", "batch", x.id); return send(res, 201, { id: x.id });
  }
  if (p === "/v1/warehouses" && m === "POST") {
    if (!b.name) return fail(res, 400, "valid name is required");
    const x = { id: uuid(), tenant_id: T, name: b.name, location: b.location || "" }; db.warehouses.push(x); return send(res, 201, { id: x.id });
  }
  if (p === "/v1/inventory/adjust" && m === "POST") {
    if (!b.delta || !b.reason) return fail(res, 400, "batch_id, warehouse_id, non-zero delta and reason are required");
    const bt = mine("batches").find((x) => x.id === b.batch_id), w = mine("warehouses").find((x) => x.id === b.warehouse_id);
    if (!bt || !w || bt.status !== "active") return fail(res, 409, "insufficient stock or invalid reference");
    let inv = mine("inventory").find((x) => x.batch_id === bt.id && x.warehouse_id === w.id);
    if (!inv) db.inventory.push((inv = { tenant_id: T, batch_id: bt.id, warehouse_id: w.id, quantity: 0 }));
    if (inv.quantity + b.delta < 0) return fail(res, 409, "insufficient stock or invalid reference");
    inv.quantity += b.delta; aud("inventory.adjusted", "batch", bt.id, { delta: b.delta, reason: b.reason }); return send(res, 200, { status: "adjusted" });
  }
  if (p === "/v1/shipments" && m === "POST") {
    if (!b.reference || !b.origin_warehouse_id || !b.destination || !b.items?.length) return fail(res, 400, "reference, origin_warehouse_id, destination and items are required");
    if (!mine("warehouses").some((x) => x.id === b.origin_warehouse_id) || mine("shipments").some((x) => x.reference === b.reference)) return fail(res, 400, "invalid warehouse or duplicate reference");
    for (const it of b.items) { if (!(it.quantity > 0)) return fail(res, 400, "item quantities must be positive"); if (!mine("batches").some((x) => x.id === it.batch_id)) return fail(res, 400, "batch not found in this organization"); }
    const x = { id: uuid(), tenant_id: T, reference: b.reference, origin: b.origin_warehouse_id, destination: b.destination, status: "draft", created_at: now() };
    db.shipments.push(x); b.items.forEach((it) => db.items.push({ tenant_id: T, shipment_id: x.id, ...it })); return send(res, 201, { id: x.id, status: "draft" });
  }
  let mt;
  if ((mt = p.match(/^\/v1\/shipments\/([^/]+)\/dispatch$/)) && m === "POST") {
    const sh = mine("shipments").find((x) => x.id === mt[1] && x.status === "draft");
    if (!sh) return fail(res, 404, "draft shipment not found");
    const its = db.items.filter((x) => x.shipment_id === sh.id);
    for (const it of its) {
      const inv = mine("inventory").find((x) => x.batch_id === it.batch_id && x.warehouse_id === sh.origin);
      if (!inv || inv.quantity < it.quantity || mine("batches").find((x) => x.id === it.batch_id).status !== "active") return fail(res, 409, "insufficient inventory for batch " + it.batch_id);
    }
    its.forEach((it) => (mine("inventory").find((x) => x.batch_id === it.batch_id && x.warehouse_id === sh.origin).quantity -= it.quantity));
    sh.status = "dispatched"; return send(res, 200, { id: sh.id, status: "dispatched" });
  }
  if ((mt = p.match(/^\/v1\/trace\/batches\/(.+)$/)) && m === "GET") {
    const bt = mine("batches").find((x) => x.id === mt[1]);
    if (!bt) return fail(res, 404, "batch not found");
    const pr = db.products.find((x) => x.id === bt.product_id);
    const shipments = db.items.filter((x) => x.batch_id === bt.id && x.tenant_id === T).map((it) => { const s = db.shipments.find((x) => x.id === it.shipment_id); return { shipment_id: s.id, reference: s.reference, destination: s.destination, status: s.status, quantity: it.quantity, created_at: s.created_at }; });
    return send(res, 200, { batch_id: bt.id, batch_code: bt.batch_code, sku: pr.sku, product: pr.name, status: bt.status, quantity_produced: bt.quantity_produced, shipments });
  }
  if (p === "/v1/recalls" && m === "POST") {
    if (!["owner", "admin", "manager"].includes(role)) return fail(res, 403, "insufficient role");
    if (!b.recall_number || !b.title || !b.reason || !b.batch_ids?.length || !["low", "medium", "high", "critical"].includes(b.severity)) return fail(res, 400, "recall_number, title, reason, severity and batch_ids are required");
    if (mine("recalls").some((x) => x.recall_number === b.recall_number)) return fail(res, 409, "recall number already exists or invalid");
    if (!b.batch_ids.every((id) => mine("batches").some((x) => x.id === id))) return fail(res, 400, "batch not found in this organization");
    const x = { id: uuid(), tenant_id: T, recall_number: b.recall_number, title: b.title, reason: b.reason, severity: b.severity, status: "open", created_at: now() };
    db.recalls.push(x); b.batch_ids.forEach((id) => (mine("batches").find((y) => y.id === id).status = "recalled")); aud("recall.initiated", "recall", x.id, { severity: b.severity });
    return send(res, 201, { id: x.id, status: "open" });
  }
  if (p === "/v1/recalls" && m === "GET") return send(res, 200, mine("recalls").slice().reverse().map(({ tenant_id, ...x }) => x));
  if (p === "/v1/audit" && m === "GET") return send(res, 200, mine("audit").slice().reverse().slice(0, 100).map(({ tenant_id, ...x }) => x));
  return fail(res, 404, "route not found");
}).listen(Number(process.env.PORT || 8080), () => console.log("Mock ProdCannon API on :" + (process.env.PORT || 8080)));
