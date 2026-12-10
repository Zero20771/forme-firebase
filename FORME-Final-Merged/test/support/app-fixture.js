const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire, isBuiltin } = require("node:module");
const { compileFunction } = require("node:vm");
const { MemoryFirestore } = require("./memory-firestore");

// Execute the application's real route registrations and handlers without
// opening a port, loading .env, contacting Firebase, or writing shared data.
function openApp(entry = path.resolve(__dirname, "../../server.js")) {
  const db = new MemoryFirestore();
  const routes = [], emails = [], logs = [];
  const identities = new Map([["manager", { uid: "manager", email: "admin@example.test" }], ["buyer", { uid: "buyer", email: "buyer@example.test" }], ["other", { uid: "other", email: "other@example.test" }]]);
  const missing = () => Object.assign(Error("User not found"), { code: "auth/user-not-found" });
  const auth = {
    async getUser(id) { if (!identities.has(id)) throw missing(); return identities.get(id); },
    async getUserByEmail(email) { const row = [...identities.values()].find(i => i.email === email); if (!row) throw missing(); return row; },
    async createUser(input) { const row = { ...input, uid: "registered-" + identities.size }; identities.set(row.uid, row); return row; },
    async updateUser(id, input) { Object.assign(await this.getUser(id), input); },
    async deleteUser(id) { if (!identities.delete(id)) throw missing(); },
  };
  for (const [id, role] of [["manager", "admin"], ["buyer", "customer"], ["other", "customer"]])
    db.seed("customer", id, { customer_id: id, role, first_name: id, email: identities.get(id).email });
  const app = { use() {}, listen() {} };
  for (const method of ["get", "post", "put", "delete"]) {
    app[method] = (pattern, handler) => routes.push({ method, pattern, handler });
  }
  const express = Object.assign(() => app, { json() {}, static() {} });
  const admin = {
    initializeApp() {},
    credential: { applicationDefault() { return {}; } },
    firestore: () => db, auth: () => auth,
  };
  const replacements = {
    express, "express-session": () => ({}), "firebase-admin": admin,
    dotenv: { config() {} },
    nodemailer: { createTransport() { return { async sendMail(mail) { emails.push(mail); } }; } },
  };
  const env = { SESSION_SECRET: "unit-test-only", FIREBASE_API_KEY: "unit-test-only",
    FIREBASE_PROJECT_ID: "demo-forme-tests", SMTP_HOST: "local-test", SMTP_PORT: "587", SMTP_USER: "test", SMTP_PASS: "test", SMTP_FROM: "test@example.test" };
  const errors = [];
  const localConsole = { log: (...messages) => logs.push(messages.join(" ")), error: (message) => errors.push(String(message)) };
  const noNetwork = () => { throw Error("Network access is disabled in isolated tests"); };
  const loaded = new Map();
  function load(filename) {
    if (loaded.has(filename)) return loaded.get(filename).exports;
    const mod = { exports: {} };
    loaded.set(filename, mod);
    const local = createRequire(filename);
    function requireIsolated(name) {
      if (Object.hasOwn(replacements, name)) return replacements[name];
      if (isBuiltin(name)) return local(name);
      if (name.startsWith(".")) return load(local.resolve(name));
      throw Error("Missing test adapter for dependency " + name);
    }
    requireIsolated.main = loaded.get(entry);
    const fn = compileFunction(fs.readFileSync(filename, "utf8"),
      ["require", "process", "console", "fetch", "__dirname", "__filename", "module", "exports"],
      { filename });
    fn(requireIsolated, { env, argv: [] }, localConsole, noNetwork,
      path.dirname(filename), filename, mod, mod.exports);
    return mod.exports;
  }
  load(entry);

  async function request(method, endpoint, body = {}, role = "admin", options = {}) {
    const url = new URL(endpoint, "http://unit.test/api/");
    const segments = url.pathname.split("/");
    for (const route of routes) {
      if (route.method !== method.toLowerCase()) continue;
      const pattern = route.pattern.split("/");
      if (segments.length !== pattern.length) continue;
      const params = {};
      if (!pattern.every((part, i) => {
        if (!part.startsWith(":")) return part === segments[i];
        params[part.slice(1)] = segments[i];
        return true;
      })) continue;
      const response = {
        statusCode: 200, status(code) { this.statusCode = code; return this; },
        json(data) { this.data = data; },
      };
      const session = options.session || (role ? { user: { id: role === "customer" ? (options.uid || "buyer") : "manager", role } } : {});
      session.destroy ||= callback => { delete session.user; callback(); };
      await route.handler({ session, params, body, query: Object.fromEntries(url.searchParams) }, response);
      if (response.statusCode >= 500 && !options.allowServerError)
        assert.fail(method + " " + endpoint + " returned " + response.statusCode + " (" + errors.at(-1) + ")");
      return { status: response.statusCode, data: response.data };
    }
    assert.fail("No route registered for " + method + " " + endpoint);
  }

  async function ok(method, endpoint, body, role) {
    const res = await request(method, endpoint, body, role);
    assert.ok(res.status >= 200 && res.status < 300,
      method + " " + endpoint + " returned " + res.status + " " + JSON.stringify(res.data));
    return res.data;
  }

  async function rejected(method, endpoint, body, role, expectedStatus) {
    const res = await request(method, endpoint, body, role);
    if (expectedStatus) assert.equal(res.status, expectedStatus, JSON.stringify(res.data));
    else assert.ok(res.status >= 400 && res.status < 500, JSON.stringify(res));
    assert.ok(res.data.error, "Validation errors must provide a message");
  }

  return { db, request, ok, rejected, identities, emails, logs, routes };
}

function shopFixture() {
  const app = openApp();
  app.db.seed("category", 1, { category_id: 1, category_name: "Travel" });
  app.db.seed("category", 2, { category_id: 2, category_name: "Essentials" });
  return app;
}

const product = {
  product_name: "Field bag", description: "A cotton shoulder bag.", price: 20.25, category_ids: [1, 2],
};

async function addProduct(app, edits = {}) {
  const result = await app.ok("POST", "admin/products", { ...product, ...edits, confirm: true });
  assert.ok(Number.isSafeInteger(result.product_id));
  return result.product_id;
}

async function addStock(app, id, quantity = 6, reorder_level = 4) {
  await app.ok("POST", "admin/inventory", { product_id: id, quantity, reorder_level });
  return app.ok("GET", "admin/inventory/" + id);
}

module.exports = { openApp, shopFixture, product, addProduct, addStock };
