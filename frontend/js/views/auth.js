import { api } from "../api.js";
import { session } from "../store.js";
import { h, s, field, input, wireForm } from "../ui.js";

// A grid of lots; one goes red and the recall spreads along its shipments.
function gridArt() {
  const cols = 15, rows = 10, size = 26, gap = 6;
  const spread = new Set(["4,5", "5,5", "6,5", "7,5", "6,4", "7,4", "8,4", "8,5", "9,5", "6,6", "7,6", "7,7", "10,5", "11,5", "11,4", "5,4"]);
  const svg = s("svg", { class: "grid-art", viewBox: `0 0 ${cols * (size + gap)} ${rows * (size + gap)}`, "aria-hidden": "true" });
  let n = 0;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const hot = spread.has(`${x},${y}`);
    const r = s("rect", { x: x * (size + gap), y: y * (size + gap), width: size, height: size, rx: 3, class: hot ? "cell hot" : "cell" });
    if (hot && n > 8) r.classList.add("warm");
    if (hot) { r.style.setProperty("--d", `${(n++) * 90 + 500}ms`); }
    svg.append(r);
  }
  svg.querySelector(".hot")?.classList.add("origin");
  return svg;
}

export function renderAuth(root, { onSignedIn, notice }) {
  let mode = location.hash === "#/register" ? "register" : "login";
  const panel = h("div", { class: "auth-panel" });
  const draw = () => {
    panel.replaceChildren();
    const isLogin = mode === "login";
    const form = h("form", { class: "form" },
      h("h1", null, isLogin ? "Sign in" : "Create your organization"),
      isLogin && notice && h("div", { class: "banner banner-warn" }, notice),
      !isLogin && field("Organization", input("organization", { required: true, placeholder: "Northstar Foods" })),
      field(isLogin ? "Organization slug" : "Slug", input("slug", { required: true, placeholder: "northstar-foods", pattern: "[a-z0-9][a-z0-9\\-]{2,39}", autocapitalize: "none", spellcheck: "false" }),
        isLogin ? "The short name you registered with." : "3–40 characters: lowercase letters, numbers, hyphens."),
      !isLogin && field("Your name", input("name", { required: true, autocomplete: "name" })),
      field("Email", input("email", { type: "email", required: true, autocomplete: "email" })),
      field("Password", input("password", { type: "password", required: true, minlength: isLogin ? 1 : 12, autocomplete: isLogin ? "current-password" : "new-password" }), isLogin ? null : "At least 12 characters."),
      h("div", { class: "actions" }, h("button", { class: "btn btn-primary", type: "submit" }, isLogin ? "Sign in" : "Create organization")),
      h("p", { class: "switch" }, isLogin ? "New here? " : "Already registered? ",
        h("a", { href: isLogin ? "#/register" : "#/login", onclick: (e) => { e.preventDefault(); mode = isLogin ? "register" : "login"; history.replaceState(null, "", `#/${mode}`); draw(); } },
          isLogin ? "Create an organization" : "Sign in")));
    wireForm(form, async (v) => {
      const email = v.email.trim().toLowerCase(), slug = v.slug.trim().toLowerCase();
      const res = isLogin
        ? await api.login({ tenant_slug: slug, email, password: v.password })
        : await api.register({ organization: v.organization.trim(), slug, name: v.name.trim(), email, password: v.password });
      session.set({ token: res.access_token, expiresAt: Date.now() + (res.expires_in ?? 900) * 1000, slug, email, org: isLogin ? null : v.organization.trim(), tenantId: res.tenant_id });
      const me = await api.me();
      session.set({ ...session.get(), userId: me.UserID, tenantId: me.TenantID, role: me.Role });
      onSignedIn();
    }, isLogin ? "Sign in" : "Create organization");
    panel.append(form);
    form.querySelector("input")?.focus();
  };
  draw();
  root.replaceChildren(h("main", { class: "auth" },
    h("section", { class: "auth-art" },
      h("div", { class: "brand brand-lg" }, brandMark(), "ProdCannon"),
      gridArt(),
      h("p", { class: "auth-line" }, "When a batch goes wrong, know in minutes which shipments carried it and where they went.")),
    panel));
}

export function brandMark() {
  const svg = s("svg", { class: "mark", viewBox: "0 0 24 24", "aria-hidden": "true" });
  for (let i = 0; i < 9; i++) svg.append(s("rect", { x: 3 + (i % 3) * 6.5, y: 3 + Math.floor(i / 3) * 6.5, width: 5, height: 5, rx: 1, class: i === 4 ? "mk-hot" : "mk" }));
  return svg;
}
