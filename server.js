require("dotenv").config();
const { createHash } = require("node:crypto");
const express = require("express"),
  session = require("express-session"),
  admin = require("firebase-admin");
admin.initializeApp({
  credential: admin.credential.applicationDefault(),
  projectId: process.env.FIREBASE_PROJECT_ID,
});
const db = admin.firestore(),
  app = express();
if (!process.env.SESSION_SECRET || !process.env.FIREBASE_API_KEY)
  throw Error("Configure .env first");
app.use(express.json());
app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: "strict" },
  }),
);
app.use(express.static("public"));
const fail = (m, status = 400) => {
  throw Object.assign(Error(m), { status });
};
const route = (method, path, role, fn) =>
  app[method]("/api" + path, async (r, s) => {
    try {
      if (role && !r.session.user) fail("Please sign in", 401);
      if (role && role !== "any" && r.session.user.role !== role)
        fail("Access denied", 403);
      s.json(await fn(r));
    } catch (e) {
      console.error(e.message);
      s.status(e.status || 500).json({
        error: e.status ? e.message : "Database or server error",
      });
    }
  });
const col = (n) => db.collection(n),
  ref = (n, id) => col(n).doc(String(id)),
  read = async (n, id, t = db) =>
    (await (t === db ? ref(n, id).get() : t.get(ref(n, id)))).data(),
  list = async (q, t = db) =>
    (await (t === db ? q.get() : t.get(q))).docs.map((d) => d.data());
// Firestore itself has no numeric auto increment; allocate safe numeric IDs transactionally.
async function next(n, t) {
  const d = ref("counters", n),
    s = await t.get(d),
    id = (s.data()?.value || 0) + 1;
  return { id, write: () => t.set(d, { value: id }) };
}
const today = () =>
    new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
  uid = (r) => r.session.user.id;
const valid = (p) => p.is_active && p.expiry_date >= today();
const isCalendarDate = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
route("post", "/login", null, async (r) => {
  const response = await fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" +
      encodeURIComponent(process.env.FIREBASE_API_KEY),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: r.body.email,
        password: r.body.password,
        returnSecureToken: true,
      }),
    },
  );
  if (!response.ok) fail("Invalid email or password", 401);
  const token = await response.json(),
    decoded = await admin.auth().verifyIdToken(token.idToken),
    u = await read("customer", decoded.uid);
  if (!u) fail("Account profile missing", 403);
  await new Promise((ok, no) =>
    r.session.regenerate((e) => (e ? no(e) : ok())),
  );
  return (r.session.user = {
    id: decoded.uid,
    name: u.first_name,
    role: u.role,
  });
});
route("get", "/me", null, (r) => r.session.user || null);
route("post", "/logout", null, async (r) => {
  await new Promise((ok) => r.session.destroy(ok));
  return { message: "Signed out" };
});
route("get", "/products", "customer", async () => {
  const p = await list(col("product"));
  return Promise.all(
    p.map(async (x) => ({
      ...x,
      quantity: (await read("inventory", x.product_id))?.quantity || 0,
    })),
  );
});
async function cartItems(r, t = db) {
  const items = await list(col("cart_item").where("cart_id", "==", uid(r)), t);
  return Promise.all(
    items.map(async (i) => {
      const p = await read("product", i.product_id, t),
        stock = await read("inventory", i.product_id, t);
      if (!p || !stock) fail("Product unavailable");
      return {
        ...i,
        product_name: p.product_name,
        price: p.price,
        stock: stock.quantity,
      };
    }),
  );
}
route("get", "/cart", "customer", (r) => cartItems(r));
route("put", "/cart/:id", "customer", (r) =>
  db.runTransaction(async (t) => {
    const q = r.body?.quantity,
      id = Number(r.params.id);
    if (!Number.isSafeInteger(q) || q < 0) fail("Invalid quantity");
    const p = await read("inventory", id, t);
    if (!p || q > p.quantity) fail("Insufficient stock");
    const d = ref("cart_item", uid(r) + "_" + id);
    if (q === 0) t.delete(d);
    else t.set(d, { cart_id: uid(r), product_id: id, quantity: q });
    return { message: "Cart updated" };
  }),
);
route("get", "/addresses", "customer", (r) =>
  list(col("address").where("customer_id", "==", uid(r))),
);
route("get", "/promotions", "any", async (r) =>
  (await list(col("promotion")))
    .filter((p) => r.session.user.role === "admin" || valid(p))
    .map((p) => ({ ...p, valid: valid(p) })),
);
function promoInput(b) {
  const promotion_code = typeof b?.promotion_code === "string"
    ? b.promotion_code.trim().toUpperCase()
    : "";
  const rawPercentage = b?.percentage;
  const percentage = typeof rawPercentage === "string" &&
    /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(rawPercentage.trim())
    ? Number(rawPercentage)
    : rawPercentage;
  const expiry_date = b?.expiry_date;
  if (!/^[A-Z0-9_-]{1,30}$/.test(promotion_code))
    fail("Enter a code with 1 to 30 letters, numbers, underscores or hyphens");
  if (
    !Number.isFinite(percentage) ||
    percentage < 0.01 ||
    percentage > 100 ||
    Number(percentage.toFixed(2)) !== percentage
  )
    fail("Enter a discount from 0.01% to 100% with at most two decimal places");
  if (!isCalendarDate(expiry_date) || expiry_date < today())
    fail("Enter a valid expiry date of today or later");
  return { promotion_code, percentage, expiry_date };
}
async function savePromo(r, edit) {
  return db.runTransaction(async (t) => {
    const p = promoInput(r.body),
      id = edit ? Number(r.params.id) : null,
      old = edit ? await read("promotion", id, t) : null;
    if (edit && !old) fail("Promotion not found", 404);
    const matches = await list(
      col("promotion").where("promotion_code", "==", p.promotion_code),
      t,
    );
    if (matches.some((x) => x.promotion_id !== id))
      fail("Promotion code already exists", 409);
    const counter = edit ? null : await next("promotion", t);
    const key = ref("promotion_codes", p.promotion_code),
      lock = await t.get(key);
    if (lock.exists && lock.data().promotion_id !== id)
      fail("Promotion code already exists", 409);
    const pid = id ?? counter.id;
    if (counter) counter.write();
    if (old && old.promotion_code !== p.promotion_code)
      t.delete(ref("promotion_codes", old.promotion_code));
    t.set(key, { promotion_id: pid });
    t.set(ref("promotion", pid), {
      ...p,
      promotion_id: pid,
      is_active: old?.is_active ?? true,
    });
    return { message: "Promotion saved" };
  });
}
route("post", "/promotions", "admin", (r) => savePromo(r, false));
route("put", "/promotions/:id", "admin", (r) => savePromo(r, true));
route("delete", "/promotions/:id", "admin", (r) =>
  db.runTransaction(async (t) => {
    const p = await read("promotion", r.params.id, t);
    if (!p) fail("Promotion not found", 404);
    const used = await list(
      col("orders").where("promotion_id", "==", p.promotion_id).limit(1),
      t,
    );
    if (used.length)
      t.update(ref("promotion", p.promotion_id), { is_active: false });
    else {
      t.delete(ref("promotion", p.promotion_id));
      t.delete(ref("promotion_codes", p.promotion_code));
    }
    return {
      message: used.length ? "Promotion deactivated" : "Promotion deleted",
    };
  }),
);
async function quote(r, t = db) {
  const items = await cartItems(r, t);
  if (!items.length) fail("Cart is empty");
  if (items.some((i) => i.quantity > i.stock || i.quantity <= 0))
    fail("Insufficient stock");
  let promo = null;
  const code = String(r.body.code || "")
    .trim()
    .toUpperCase();
  if (code) {
    [promo] = await list(
      col("promotion").where("promotion_code", "==", code),
      t,
    );
    if (!promo || !valid(promo)) fail("Invalid or expired promotion");
  }
  const cents = items.reduce(
      (s, i) => s + Math.round(i.price * 100) * i.quantity,
      0,
    ),
    discount = Math.round((cents * (promo?.percentage || 0)) / 100);
  const signature = createHash('sha256').update(JSON.stringify({
    items: items.map(i => [i.product_id, i.quantity, Math.round(i.price * 100)]).sort((a,b) => Number(a[0]) - Number(b[0])),
    promo: promo ? [promo.promotion_id, promo.promotion_code, promo.percentage] : null,
    cents, discount
  })).digest('hex');
  return {
    signature,
    items,
    promo,
    subtotal: cents / 100,
    discount: discount / 100,
    total: (cents - discount) / 100,
  };
}
route("post", "/quote", "customer", (r) => quote(r));
route("post", "/orders", "customer", (r) =>
  db.runTransaction(async (t) => {
    if (r.body.confirm !== true) fail("Confirm simulated payment");
    const a = await read("address", r.body.address_id, t);
    if (!a || a.customer_id !== uid(r)) fail("Select your delivery address");
    const q = await quote(r, t);
    if (!Number.isSafeInteger(r.body.expected_total_cents) ||
        r.body.expected_total_cents !== Math.round(q.total * 100) ||
        r.body.expected_quote !== q.signature)
      fail('Order details changed. Please review and confirm again.', 409);
    const counter = await next("orders", t),
      id = counter.id;
    counter.write();
    t.set(ref("orders", id), {
      order_id: id,
      customer_id: uid(r),
      promotion_id: q.promo?.promotion_id ?? null,
      promotion_code_snapshot: q.promo?.promotion_code ?? null,
      promotion_percentage_snapshot: q.promo?.percentage ?? 0,
      address_id: a.address_id,
      date:
        today() +
        " " +
        new Date(Date.now() + 8 * 3600000).toISOString().slice(11, 19),
      status: "Pending",
      total_amount: q.total,
      discount_amount: q.discount,
      shipping_address_snapshot: [
        a.recipient_name,
        a.recipient_phone,
        a.address_line,
        a.city,
        a.state,
        a.postcode,
        a.country,
      ].join(", "),
    });
    for (const i of q.items) {
      t.set(ref("order_item", id + "_" + i.product_id), {
        order_id: id,
        product_id: i.product_id,
        product_name: i.product_name,
        quantity: i.quantity,
        unit_price: i.price,
      });
      t.update(ref("inventory", i.product_id), {
        quantity: i.stock - i.quantity,
      });
      t.delete(ref("cart_item", uid(r) + "_" + i.product_id));
    }
    return { message: "Order placed successfully", id };
  }),
);
route("get", "/orders", "any", async (r) =>
  (
    await list(
      r.session.user.role === "admin"
        ? col("orders")
        : col("orders").where("customer_id", "==", uid(r)),
    )
  ).sort((a, b) => b.order_id - a.order_id),
);
async function owned(r, t = db) {
  const o = await read("orders", r.params.id, t);
  if (!o || (r.session.user.role !== "admin" && o.customer_id !== uid(r)))
    fail("Order not found", 404);
  return o;
}
route("get", "/orders/:id", "any", async (r) => {
  const o = await owned(r);
  return {
    ...o,
    items: await list(col("order_item").where("order_id", "==", o.order_id)),
  };
});
route("put", "/orders/:id", "admin", (r) =>
  db.runTransaction(async (t) => {
    const o = await owned(r, t);
    if (
      { Pending: "Processing", Processing: "Shipped", Shipped: "Delivered" }[
        o.status
      ] !== r.body.status ||
      !r.body.status
    )
      fail("Invalid status transition");
    t.update(ref("orders", o.order_id), { status: r.body.status });
    return { message: "Status updated" };
  }),
);
route("delete", "/orders/:id", "any", (r) =>
  db.runTransaction(async (t) => {
    const o = await owned(r, t);
    if (!["Pending", "Processing"].includes(o.status))
      fail("Order cannot be cancelled");
    const items = await list(
      col("order_item").where("order_id", "==", o.order_id),
      t,
    );
    const stocks = await Promise.all(
      items.map((i) => read("inventory", i.product_id, t)),
    );
    if (stocks.some((s) => !s)) fail("Inventory missing");
    t.update(ref("orders", o.order_id), { status: "Cancelled" });
    items.forEach((i, j) =>
      t.update(ref("inventory", i.product_id), {
        quantity: stocks[j].quantity + i.quantity,
      }),
    );
    return { message: "Order cancelled and stock restored" };
  }),
);
route("get", "/analytics", "admin", async (r) => {
  const { start, end } = r.query;
  if (!isCalendarDate(start) || !isCalendarDate(end) || start > end)
    fail("Invalid date range");
  const orders = (
      await list(col("orders").where("status", "==", "Delivered"))
    ).filter((o) => o.date.slice(0, 10) >= start && o.date.slice(0, 10) <= end),
    months = {},
    products = {};
  let revenue = 0;
  for (const o of orders) {
    revenue += o.total_amount;
    const m = o.date.slice(0, 7);
    months[m] = (months[m] || 0) + o.total_amount;
    for (const i of await list(
      col("order_item").where("order_id", "==", o.order_id),
    )) {
      products[i.product_id] ??= { product_name: i.product_name, units: 0 };
      products[i.product_id].units += i.quantity;
    }
  }
  return {
    summary: {
      orders: orders.length,
      revenue,
      average: orders.length ? revenue / orders.length : 0,
    },
    monthly: Object.keys(months)
      .sort()
      .map((month) => ({ month, revenue: months[month] })),
    products: Object.values(products)
      .sort((a, b) => b.units - a.units)
      .slice(0, 5),
  };
});
async function seed() {
  for (const role of ["admin", "customer"]) {
    const email = role + "@forme.test";
    let u;
    try {
      u = await admin.auth().getUserByEmail(email);
    } catch (e) {
      if (e.code !== "auth/user-not-found") throw e;
      u = await admin.auth().createUser({ email, password: "Demo1234!" });
    }
    await ref("customer", u.uid).set({
      customer_id: u.uid,
      first_name: role,
      last_name: "Demo",
      email,
      role,
    });
    if (role === "customer") {
      await ref("cart", u.uid).set({ cart_id: u.uid, customer_id: u.uid });
      await ref("address", 1).set({
        address_id: 1,
        customer_id: u.uid,
        recipient_name: "Demo Customer",
        recipient_phone: "0123456789",
        address_line: "10 Jalan Demo",
        city: "Kuala Lumpur",
        state: "Kuala Lumpur",
        postcode: "50000",
        country: "Malaysia",
        is_default: true,
      });
    }
  }
  for (const [id, name, price, quantity] of [
    [1, "Wireless headphones", 185, 30],
    [2, "Travel backpack", 640, 20],
    [3, "Steel water bottle", 65, 50],
  ]) {
    if (!(await ref("product", id).get()).exists)
      await ref("product", id).set({
        product_id: id,
        product_name: name,
        price,
        description: "Everyday essentials",
      });
    if (!(await ref("inventory", id).get()).exists)
      await ref("inventory", id).set({
        inventory_id: id,
        product_id: id,
        quantity,
        reorder_level: 5,
      });
  }
  console.log(
    "Demo accounts and products ready. Create promotions in admin UI.",
  );
}
if (process.argv.includes("--seed"))
  seed()
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
else
  app.listen(process.env.PORT || 3000, () =>
    console.log(
      "FORME running at http://localhost:" + (process.env.PORT || 3000),
    ),
  );
