require("dotenv").config();
const { createHash } = require("node:crypto");
const express = require("express"),
  session = require("express-session"),
  admin = require("firebase-admin"),
  nodemailer = require("nodemailer"),
  crypto = require("crypto");
admin.initializeApp({
  credential: admin.credential.applicationDefault(),
  projectId: process.env.FIREBASE_PROJECT_ID,
});
const db = admin.firestore(),
  app = express();
if (!process.env.SESSION_SECRET || !process.env.FIREBASE_API_KEY)
  throw Error("Configure .env first");
app.use(express.json({ limit: "4mb" }));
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
function promotionStatus(p, date = today()) {
  if (!p.is_active) return "Inactive";
  if (p.expiry_date < date) return "Expired";
  if (p.start_date && p.start_date > date) return "Scheduled";
  return "Active";
}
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
    username: u.username || u.first_name,
    role: u.role,
  });
});
route("get", "/me", null, (r) => r.session.user || null);
route("post", "/logout", null, async (r) => {
  await new Promise((ok) => r.session.destroy(ok));
  return { message: "Signed out" };
});

function customerProfileInput(body) {
  const first_name = String(body.first_name || "").trim();
  const last_name = String(body.last_name || "").trim();
  const email = String(body.email || "").trim().toLowerCase();

  if (!first_name || first_name.length > 50)
    fail("First name is required and must be 50 characters or fewer");
  if (!last_name || last_name.length > 50)
    fail("Last name is required and must be 50 characters or fewer");
  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  )
    fail("Please enter a valid email address");

  return { first_name, last_name, email };
}

// Email OTP verification. Only a hash of the code is stored in Firestore.
const otpCollection = col("email_verifications");
const emailKey = (email) => crypto.createHash("sha256").update(email).digest("hex");
const otpHash = (email, code) =>
  crypto.createHmac("sha256", process.env.SESSION_SECRET)
    .update(email + ":" + code).digest("hex");
const mailer = () => {
  const required = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM"];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length) fail("Email service is not configured. Missing: " + missing.join(", "), 503);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT),
    secure: process.env.SMTP_SECURE === "true",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
};

route("post", "/register/send-code", null, async (r) => {
  const email = String(r.body.email || "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    fail("Please enter a valid email address");

  try {
    await admin.auth().getUserByEmail(email);
    fail("An account with this email already exists", 409);
  } catch (e) {
    if (e.status) throw e;
    if (e.code !== "auth/user-not-found") throw e;
  }

  const doc = otpCollection.doc(emailKey(email));
  const now = Date.now();
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  const sendState = await db.runTransaction(async (t) => {
    const snap = await t.get(doc);
    const previous = snap.data() || {};
    if (previous.resendAfter && now < previous.resendAfter)
      fail("Please wait before requesting another verification code", 429);
    const sameWindow = previous.windowStart && now - previous.windowStart < 3600000;
    if (sameWindow && (previous.sendCount || 0) >= 5)
      fail("Too many verification emails. Please try again in an hour", 429);
    t.set(doc, {
      email,
      codeHash: otpHash(email, code),
      expiresAt: now + 5 * 60 * 1000,
      resendAfter: now + 60 * 1000,
      attempts: 0,
      verified: false,
      windowStart: sameWindow ? previous.windowStart : now,
      sendCount: sameWindow ? (previous.sendCount || 0) + 1 : 1,
    });
    return true;
  });

  try {
    await mailer().sendMail({
      from: process.env.SMTP_FROM,
      to: email,
      subject: "Your FORME verification code",
      text: `Your FORME verification code is ${code}. It expires in 5 minutes. If you did not request this code, you can ignore this email.`,
      html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px"><h2>Verify your email</h2><p>Your FORME verification code is:</p><div style="font-size:32px;font-weight:bold;letter-spacing:8px;padding:16px 0">${code}</div><p>This code expires in 5 minutes. Do not share it with anyone.</p></div>`,
    });
  } catch (e) {
    await doc.delete().catch(() => {});
    console.error("OTP email delivery failed:", e.message);
    fail("Unable to send verification email. Please check the email service settings", 503);
  }
  return { message: "Verification code sent. Please check your email." };
});

route("post", "/register/verify-code", null, async (r) => {
  const email = String(r.body.email || "").trim().toLowerCase();
  const code = String(r.body.code || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("Please enter a valid email address");
  if (!/^\d{6}$/.test(code)) fail("Please enter the 6-digit verification code");
  const doc = otpCollection.doc(emailKey(email));
  const result = await db.runTransaction(async (t) => {
    const snap = await t.get(doc);
    if (!snap.exists) return { error: "Please request a verification code first" };
    const data = snap.data();
    if (data.verified && Date.now() <= data.verifiedExpiresAt) return { verified: true };
    if (Date.now() > data.expiresAt) {
      t.delete(doc);
      return { error: "Verification code has expired. Please request a new one" };
    }
    if ((data.attempts || 0) >= 5)
      return { error: "Too many incorrect attempts. Please request a new code", status: 429 };
    const supplied = Buffer.from(otpHash(email, code), "hex");
    const expected = Buffer.from(data.codeHash, "hex");
    const matches = supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
    if (!matches) {
      t.update(doc, { attempts: (data.attempts || 0) + 1 });
      return { error: "Incorrect verification code" };
    }
    t.update(doc, { verified: true, verifiedAt: Date.now(), verifiedExpiresAt: Date.now() + 10 * 60 * 1000 });
    return { verified: true };
  });
  if (result.error) fail(result.error, result.status || 400);
  r.session.verifiedRegistrationEmail = email;
  return { message: "Email verified successfully" };
});

// Customer registration: require a verified email before creating Auth/profile/cart.
route("post", "/register", null, async (r) => {
  const profile = customerProfileInput(r.body);
  if (r.session.verifiedRegistrationEmail !== profile.email)
    fail("Please verify your email address before registering", 403);
  const verificationRef = otpCollection.doc(emailKey(profile.email));
  const verification = await verificationRef.get();
  if (!verification.exists || !verification.data().verified || Date.now() > verification.data().verifiedExpiresAt)
    fail("Email verification is missing or expired. Please verify again", 403);
  const password = String(r.body.password || "");
  if (password.length < 6 || password.length > 128)
    fail("Password must contain between 6 and 128 characters");

  let user;
  try {
    user = await admin.auth().createUser({
      email: profile.email,
      password,
      displayName: profile.first_name + " " + profile.last_name,
    });
  } catch (e) {
    if (e.code === "auth/email-already-exists")
      fail("An account with this email already exists", 409);
    throw e;
  }

  try {
    const batch = db.batch();
    batch.set(ref("customer", user.uid), {
      customer_id: user.uid,
      ...profile,
      role: "customer",
    });
    batch.set(ref("cart", user.uid), {
      cart_id: user.uid,
      customer_id: user.uid,
    });
    await batch.commit();
  } catch (e) {
    // Avoid leaving an Authentication account without its customer profile.
    await admin.auth().deleteUser(user.uid).catch(() => {});
    throw e;
  }

  await verificationRef.delete().catch(() => {});
  delete r.session.verifiedRegistrationEmail;
  return { message: "Customer account created successfully" };
});

route("get", "/customer/profile", "customer", async (r) => {
  const customer = await read("customer", uid(r));
  if (!customer) fail("Customer profile not found", 404);
  return {
    first_name: customer.first_name || "",
    last_name: customer.last_name || "",
    email: customer.email || "",
    username: customer.username || "",
    phone: customer.phone || "",
    gender: customer.gender || "",
    date_of_birth: customer.date_of_birth || "",
  };
});

route("put", "/customer/profile", "customer", async (r) => {
  const customerId = uid(r);
  const customer = await read("customer", customerId);
  if (!customer) fail("Customer profile not found", 404);

  const first_name = String(r.body.first_name || "").trim();
  const last_name = String(r.body.last_name || "").trim();
  const username = String(r.body.username || "").trim();
  const username_lower = username.toLowerCase();
  const phone = String(r.body.phone || "").trim();
  const gender = String(r.body.gender || "").trim();
  const date_of_birth = String(r.body.date_of_birth || "").trim();

  if (!first_name || first_name.length > 50)
    fail("First name is required and must be 50 characters or fewer");
  if (!last_name || last_name.length > 50)
    fail("Last name is required and must be 50 characters or fewer");
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username))
    fail("Username must be 3-20 characters and use only letters, numbers or underscores");
  if (phone.length > 25 || (phone && !/^\+?[0-9 ()-]{7,25}$/.test(phone)))
    fail("Please enter a valid phone number");
  if (!["", "male", "female", "other", "prefer_not_to_say"].includes(gender))
    fail("Please select a valid gender option");
  if (date_of_birth) {
    const parsed = new Date(date_of_birth + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date_of_birth) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date_of_birth || date_of_birth > new Date().toISOString().slice(0, 10))
      fail("Please enter a valid date of birth");
  }

  const usernameMatches = await col("customer").where("username_lower", "==", username_lower).get();
  if (usernameMatches.docs.some((doc) => doc.id !== customerId))
    fail("This username is already taken", 409);

  const profile = {
    first_name,
    last_name,
    username,
    username_lower,
    phone,
    gender,
    date_of_birth,
  };
  await admin.auth().updateUser(customerId, {
    displayName: first_name + " " + last_name,
  });
  await ref("customer", customerId).update(profile);
  r.session.user.name = first_name;
  r.session.user.username = username;
  return { message: "Customer profile updated successfully", profile };
});

route("delete", "/customer/account", "customer", async (r) => {
  const customerId = uid(r);
  const orders = await list(
    col("orders").where("customer_id", "==", customerId),
  );
  if (orders.some((o) => ["Pending", "Processing", "Shipped"].includes(o.status)))
    fail("Please resolve your active orders before deleting your account");

  const [items, addresses] = await Promise.all([
    list(col("cart_item").where("cart_id", "==", customerId)),
    list(col("address").where("customer_id", "==", customerId)),
  ]);

  // Remove the Firebase Authentication account first. Historical orders and
  // order items are deliberately retained for the store's transaction records.
  await admin.auth().deleteUser(customerId);

  const batch = db.batch();
  items.forEach((item) =>
    batch.delete(ref("cart_item", customerId + "_" + item.product_id)),
  );
  addresses.forEach((address) =>
    batch.delete(ref("address", address.address_id)),
  );
  batch.delete(ref("cart", customerId));
  batch.delete(ref("customer", customerId));
  await batch.commit();

  await new Promise((resolve) => r.session.destroy(() => resolve()));
  return { message: "Customer account deleted successfully" };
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
route("post", "/addresses", "customer", async (r) => {
  const address = {
    recipient_name: String(r.body.recipient_name || "").trim(),
    recipient_phone: String(r.body.recipient_phone || "").trim(),
    address_line: String(r.body.address_line || "").trim(),
    city: String(r.body.city || "").trim(),
    state: String(r.body.state || "").trim(),
    postcode: String(r.body.postcode || "").trim(),
    country: String(r.body.country || "").trim(),
  };
  const limits = {
    recipient_name: 100,
    recipient_phone: 30,
    address_line: 250,
    city: 80,
    state: 80,
    postcode: 20,
    country: 80,
  };
  for (const [field, value] of Object.entries(address)) {
    if (!value || value.length > limits[field])
      fail(`${field.replaceAll("_", " ")} is required and must be ${limits[field]} characters or fewer`);
  }

  const customerId = uid(r);
  const existing = await list(
    col("address").where("customer_id", "==", customerId),
  );
  const addressId = await db.runTransaction(async (t) => {
    const counterRef = ref("counters", "address");
    const counter = await t.get(counterRef);
    const existingMax = existing.reduce(
      (max, item) => Math.max(max, Number(item.address_id) || 0),
      0,
    );
    const id = Math.max(counter.data()?.value || 0, existingMax) + 1;
    t.set(counterRef, { value: id });
    t.set(ref("address", id), {
      address_id: id,
      customer_id: customerId,
      ...address,
      is_default: existing.length === 0,
    });
    return id;
  });
  return {
    message: "Delivery address saved successfully",
    address: { address_id: addressId, customer_id: customerId, ...address },
  };
});
route("put", "/addresses/:id", "customer", async (r) => {
  const id = Number(r.params.id), customerId = uid(r);
  const doc = await read("address", id);
  if (!doc || doc.customer_id !== customerId) fail("Address not found", 404);
  const address = {
    recipient_name: String(r.body.recipient_name || "").trim(),
    recipient_phone: String(r.body.recipient_phone || "").trim(),
    address_line: String(r.body.address_line || "").trim(),
    city: String(r.body.city || "").trim(), state: String(r.body.state || "").trim(),
    postcode: String(r.body.postcode || "").trim(), country: String(r.body.country || "").trim(),
  };
  const limits = {recipient_name:100,recipient_phone:30,address_line:250,city:80,state:80,postcode:20,country:80};
  for (const [field,value] of Object.entries(address)) if (!value || value.length > limits[field]) fail(`${field.replaceAll("_"," ")} is required and must be ${limits[field]} characters or fewer`);
  await ref("address", id).update(address);
  return {message:"Delivery address updated successfully"};
});
route("put", "/addresses/:id/default", "customer", async (r) => {
  const id = Number(r.params.id), customerId = uid(r);
  const doc = await read("address", id);
  if (!doc || doc.customer_id !== customerId) fail("Address not found", 404);
  const all = await list(col("address").where("customer_id", "==", customerId));
  const batch = db.batch();
  all.forEach(a => batch.update(ref("address", a.address_id), {is_default: Number(a.address_id) === id}));
  await batch.commit();
  return {message:"Your default delivery address has been set successfully."};
});
route("delete", "/addresses/:id", "customer", async (r) => {
  const id = Number(r.params.id), customerId = uid(r);
  const doc = await read("address", id);
  if (!doc || doc.customer_id !== customerId) fail("Address not found", 404);
  await ref("address", id).delete();
  if (doc.is_default) {
    const remaining = await list(col("address").where("customer_id", "==", customerId));
    if (remaining.length) await ref("address", remaining[0].address_id).update({is_default:true});
  }
  return {message:"Delivery address deleted successfully"};
});

route("get", "/promotions", "any", async (r) =>
  (await list(col("promotion")))
    .map((p) => {
      const status = promotionStatus(p);
      return { ...p, status, valid: status === "Active" };
    })
    .filter((p) => r.session.user.role === "admin" || p.valid),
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
  const start_date = b.start_date === "" || b.start_date == null ? null : b.start_date;
  if (start_date !== null && (!isCalendarDate(start_date) || start_date > expiry_date))
    fail("Enter a valid start date on or before the expiry date");

  const rawMinimum = b.minimum_spend;
  const minimum = typeof rawMinimum === "string" &&
    /^\d+(?:\.\d{1,2})?$/.test(rawMinimum.trim())
    ? Number(rawMinimum)
    : rawMinimum;
  const minimum_spend_cents = minimum === "" || minimum == null
    ? 0
    : typeof minimum === "number" ? Math.round(minimum * 100) : NaN;
  if (!Number.isSafeInteger(minimum_spend_cents) || minimum_spend_cents < 0 ||
      (typeof minimum === "number" && minimum_spend_cents / 100 !== minimum))
    fail("Enter a minimum spend of RM 0 or more with at most two decimal places");

  const rawLimit = b.per_customer_limit;
  const per_customer_limit = rawLimit === "" || rawLimit == null
    ? null
    : typeof rawLimit === "string" && /^\d+$/.test(rawLimit.trim())
      ? Number(rawLimit)
      : rawLimit;
  if (per_customer_limit !== null &&
      (!Number.isSafeInteger(per_customer_limit) || per_customer_limit < 1))
    fail("Enter a whole-number redemption limit of at least 1");

  return { promotion_code, percentage, expiry_date, start_date, minimum_spend_cents, per_customer_limit };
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
  const cents = items.reduce(
    (sum, item) => sum + Math.round(item.price * 100) * item.quantity,
    0,
  );
  let promo = null;
  const code = String(r.body.code || "")
    .trim()
    .toUpperCase();
  if (code) {
    [promo] = await list(
      col("promotion").where("promotion_code", "==", code),
      t,
    );
    if (!promo) fail("Promotion code not found");
    const status = promotionStatus(promo);
    if (status === "Scheduled") fail("This promotion starts on " + promo.start_date);
    if (status === "Expired") fail("This promotion has expired");
    if (status === "Inactive") fail("This promotion is inactive");

    const minimum = promo.minimum_spend_cents ?? 0;
    if (cents < minimum)
      fail("This promotion requires a cart subtotal of RM " + (minimum / 100).toFixed(2));
    if (promo.per_customer_limit != null) {
      const orders = await list(
        col("orders").where("customer_id", "==", uid(r))
          .where("promotion_id", "==", promo.promotion_id),
        t,
      );
      const redeemed = orders.filter((order) => order.status !== "Cancelled").length;
      if (redeemed >= promo.per_customer_limit)
        fail("You have reached the redemption limit for this promotion");
    }
  }
  const discount = Math.round((cents * (promo?.percentage || 0)) / 100);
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
