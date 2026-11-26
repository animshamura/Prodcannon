const read = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };

let memorySession = null;

export const session = {
  get() {
    const s = memorySession ?? read("rg.session", null);
    if (s && s.expiresAt && Date.now() > s.expiresAt) { this.clear(); return null; }
    return s;
  },
  set(s) { memorySession = s; write("rg.session", s); },
  clear() { memorySession = null; try { localStorage.removeItem("rg.session"); } catch { /* ignore */ } },
};

// The API has no list endpoints for batches, warehouses or shipments, so the
// UI remembers the ones created or traced here, scoped per organisation.
const empty = () => ({ batches: [], warehouses: [], shipments: [] });
const key = () => `rg.registry.${session.get()?.tenantId ?? "none"}`;

export const registry = {
  all() { return { ...empty(), ...read(key(), {}) }; },
  list(kind) { return this.all()[kind]; },
  find(kind, id) { return this.list(kind).find((x) => x.id === id); },
  upsert(kind, item) {
    const all = this.all();
    const i = all[kind].findIndex((x) => x.id === item.id);
    if (i >= 0) all[kind][i] = { ...all[kind][i], ...item };
    else all[kind].unshift(item);
    write(key(), all);
  },
  patch(kind, id, patch) {
    const cur = this.find(kind, id);
    if (cur) this.upsert(kind, { ...cur, ...patch });
  },
};
