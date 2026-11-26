import { session } from "./store.js";

const BASE = (window.PRODCANNON_API ?? "/api").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function request(method, path, body, { auth = true } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth) {
    const s = session.get();
    if (s) headers.Authorization = `Bearer ${s.token}`;
  }
  let res;
  try {
    res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "Can't reach the ProdCannon API. Check that the service is running.");
  }
  let data = null;
  const text = await res.text();
  if (text) { try { data = JSON.parse(text); } catch { /* non-JSON error page */ } }
  if (!res.ok) {
    if (res.status === 401 && auth) window.dispatchEvent(new Event("session-expired"));
    const msg = data?.error || (res.status === 502 || res.status === 504 ? "The API isn't responding." : `Request failed (${res.status}).`);
    throw new ApiError(res.status, msg);
  }
  return data;
}

const get = (p) => request("GET", p);
const post = (p, b) => request("POST", p, b ?? {});

export const api = {
  login: (b) => request("POST", "/v1/auth/login", b, { auth: false }),
  register: (b) => request("POST", "/v1/auth/register", b, { auth: false }),
  health: () => request("GET", "/healthz", undefined, { auth: false }),
  me: () => get("/v1/me"),
  products: () => get("/v1/products"),
  createProduct: (b) => post("/v1/products", b),
  createBatch: (b) => post("/v1/batches", b),
  createWarehouse: (b) => post("/v1/warehouses", b),
  adjustInventory: (b) => post("/v1/inventory/adjust", b),
  createShipment: (b) => post("/v1/shipments", b),
  dispatchShipment: (id) => post(`/v1/shipments/${encodeURIComponent(id)}/dispatch`),
  traceBatch: (id) => get(`/v1/trace/batches/${encodeURIComponent(id)}`),
  recalls: () => get("/v1/recalls"),
  createRecall: (b) => post("/v1/recalls", b),
  audit: () => get("/v1/audit"),
};
