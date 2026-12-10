const test = require("node:test");
const assert = require("node:assert/strict");
const { shopFixture, product, addProduct, addStock } = require("./support/app-fixture");
const { initializeCategories } = require("../modules/management");

test("repeated category initialization preserves existing IDs and names", async () => {
  const app = shopFixture(), db = app.db;
  const context = { db, ref: (collection, id) => db.collection(collection).doc(id) };
  let result = await initializeCategories(context);
  assert.equal(result.added, 1);
  assert.equal(db.value("category", 1).category_name, "Travel");
  assert.equal(db.value("category", 2).category_name, "Essentials");
  result = await initializeCategories(context);
  assert.equal(result.added, 0);
  assert.equal((await app.ok("GET", "admin/categories")).length, 3);
});

test("product allocation accounts for seed IDs, historical references and concurrent creations", async () => {
  const app = shopFixture();
  for (const id of [1, 2, 3]) {
    app.db.seed("product", id, { product_id: id, product_name: "Seed " + id, price: 1, description: "Existing" });
  }
  app.db.seed("order_item", "8_42", { order_id: 8, product_id: 42, quantity: 1, unit_price: 7 });
  const ids = await Promise.all([addProduct(app), addProduct(app)]);
  assert.equal(new Set(ids).size, 2);
  for (const id of ids) {
    assert.ok(id > 42);
    assert.equal(app.db.value("product", id).price, 20.25);
    assert.equal(app.db.value("inventory", id), undefined);
    const row = await app.ok("GET", "admin/products/" + id);
    assert.deepEqual(row.categories.map(c => c.category_id).sort(), [1, 2]);
    assert.equal(row.quantity, 0);
    assert.equal(row.has_inventory, false);
  }
  assert.equal(app.db.value("product", 1).product_name, "Seed 1");
  assert.equal((await app.ok("GET", "admin/products/1")).is_active, true);
});

test("product validation rejects incomplete, wrongly typed and out-of-range submissions atomically", async () => {
  const app = shopFixture();
  for (const invalid of [
    { product_name: "" }, { product_name: " ".repeat(7) }, { product_name: "x".repeat(121) },
    { description: "" }, { price: 0 }, { price: -9 }, { price: 1.234 },
    { price: "free" }, { price: null }, { price: 1000000 }, { category_ids: [] },
    { category_ids: [1, 999] }, { category_ids: [1, 1] }, { category_ids: "1" }, { confirm: false },
  ]) {
    await app.rejected("POST", "admin/products", { ...product, confirm: true, ...invalid });
  }
  assert.equal((await app.ok("GET", "admin/products")).length, 0);
  assert.deepEqual((await app.db.collection("product_category").get()).docs, []);
  await app.rejected("GET", "admin/products/1.5");
});

test("product listing, search, category assignment replacement and a failed edit", async () => {
  const app = shopFixture();
  const bag = await addProduct(app);
  const cup = await addProduct(app, { product_name: "Mug", description: "White ceramic", category_ids: [2] });
  assert.equal((await app.ok("GET", "admin/categories")).length, 2);
  assert.deepEqual((await app.ok("GET", "admin/products?q=FIELD")).map(x => x.product_id), [bag]);
  assert.deepEqual((await app.ok("GET", "admin/products?q=ceramic")).map(x => x.product_id), [cup]);
  assert.equal((await app.ok("GET", "admin/products?q=absent")).length, 0);
  assert.deepEqual((await app.ok("GET", "admin/products?category_id=1")).map(x => x.product_id), [bag]);
  const stock = await addStock(app, bag);
  const updated = { ...product, category_ids: [2], product_name: "Canvas bag", price: 17.49 };
  await app.rejected("PUT", "admin/products/900", updated);
  await app.rejected("PUT", "admin/products/" + bag, { ...updated, category_ids: [999] });
  assert.equal((await app.ok("GET", "admin/products/" + bag)).price, product.price);
  await app.ok("PUT", "admin/products/" + bag, updated);
  const row = await app.ok("GET", "admin/products/" + bag);
  assert.equal(row.product_id, bag);
  assert.equal(row.product_name, "Canvas bag");
  assert.equal(row.price, 17.49);
  assert.deepEqual(row.categories.map(c => c.category_id), [2]);
  assert.equal((await app.ok("GET", "admin/products?category_id=1")).length, 0);
  assert.equal((await app.ok("GET", "admin/inventory/" + bag)).version, stock.version);
});

test("optional product images accept local paths and HTTPS URLs; rejected edits preserve previous fields", async () => {
  const app = shopFixture(), id = await addProduct(app, { image_url: "images/sample.png" });
  assert.equal((await app.ok("GET", "admin/products/" + id)).image_url, "/images/sample.png");
  const changed = { ...product, image_url: "https://images.example.test/canvas.jpg" };
  await app.ok("PUT", "admin/products/" + id, changed);
  await app.ok("PUT", "admin/products/" + id, product);
  assert.equal(app.db.value("product", id).image_url, changed.image_url);
  for (const image_url of ["missing.jpg", "http://images.example.test/sample.png", 17]) {
    await app.rejected("PUT", "admin/products/" + id, { ...changed, image_url });
    assert.equal(app.db.value("product", id).image_url, changed.image_url);
  }
  await app.ok("PUT", "admin/products/" + id, { ...product, image_url: "" });
  assert.equal(app.db.value("product", id).image_url, "");
});

test("physical product deletion cleans relationships, stock and carts and never reuses its ID", async () => {
  const app = shopFixture(), id = await addProduct(app);
  await addStock(app, id);
  app.db.seed("cart_item", "buyer_" + id, { cart_id: "buyer", product_id: id, quantity: 2 });
  await app.rejected("DELETE", "admin/products/" + id, {});
  assert.ok(app.db.value("product", id));
  await app.ok("DELETE", "admin/products/" + id, { confirm: true });
  for (const collection of ["product", "inventory", "cart_item", "product_category"])
    assert.equal((await app.db.collection(collection).get()).size, 0, collection);
  assert.ok(await addProduct(app) > id);
});

test("inventory IDs use the existing inventory maximum; duplicate or invalid input never creates stock", async () => {
  const app = shopFixture(), id = await addProduct(app);
  app.db.seed("inventory", "99", { inventory_id: 123, product_id: 99, quantity: 1, reorder_level: 0 });
  await app.rejected("POST", "admin/inventory", { product_id: 1001, quantity: 1, reorder_level: 0 });
  for (const invalid of [null, -1, 1.5, 1000001, "invalid"]) {
    for (const field of ["quantity", "reorder_level"]) {
      await app.rejected("POST", "admin/inventory",
        { product_id: id, quantity: 4, reorder_level: 0, [field]: invalid });
    }
  }
  assert.equal(app.db.value("inventory", id), undefined);
  const row = await addStock(app, id, 0, 0);
  assert.ok(row.inventory_id > 123);
  assert.equal(row.product_id, id);
  assert.equal(app.db.value("inventory", id).inventory_id, row.inventory_id);
  await app.rejected("POST", "admin/inventory", { product_id: id, quantity: 9, reorder_level: 1 });
  assert.equal(app.db.value("inventory", id).quantity, 0);
  const second = await addProduct(app);
  app.db.seed("inventory", "imported", { inventory_id: 128, product_id: second, quantity: 1, reorder_level: 0 });
  await app.rejected("POST", "admin/inventory", { product_id: second, quantity: 1, reorder_level: 0 }, "admin", 409);
});

test("stock thresholds, dashboard totals, ID/name searches and filtered warnings use current records", async () => {
  const app = shopFixture(), bag = await addProduct(app), cup = await addProduct(app, { product_name: "Mug" });
  let row = await addStock(app, bag, 6, 4);
  await addStock(app, cup, 0, 2);
  for (const [quantity, level, status] of [[6, 4, "in"], [4, 4, "low"], [2, 4, "low"], [0, 4, "out"], [7, 3, "in"]]) {
    await app.ok("PUT", "admin/inventory/" + bag, { quantity, reorder_level: level, version: row.version });
    row = await app.ok("GET", "admin/inventory/" + bag);
    assert.equal(row.quantity, quantity);
    assert.equal(row.reorder_level, level);
    assert.equal(row.stock_status, status);
    const dashboard = await app.ok("GET", "admin/inventory");
    assert.equal(dashboard.stats.total_quantity, quantity);
    assert.equal(dashboard.stats.low_stock, Number(status === "low"));
    assert.equal(dashboard.stats.out_of_stock, 1 + Number(status === "out"));
    const alerts = await app.ok("GET", "admin/inventory/low-stock");
    assert.equal(alerts.some(item => item.product_id === bag), status !== "in");
    assert.ok(alerts.some(item => item.product_id === cup));
    assert.equal((await app.ok("GET", "admin/inventory?status=low")).items.length, Number(status === "low"));
  }
  for (const term of ["fieLD", bag, row.inventory_id]) {
    const result = await app.ok("GET", "admin/inventory?q=" + term);
    assert.ok(result.items.some(item => item.product_id === bag));
  }
  assert.equal((await app.ok("GET", "admin/inventory?q=missing")).items.length, 0);
});

test("concurrent stock edits allow one writer; stale versions cannot update or delete a recreated record", async () => {
  const app = shopFixture(), id = await addProduct(app), stock = await addStock(app, id);
  const edit = { quantity: 2, reorder_level: 1, version: stock.version };
  await app.rejected("PUT", "admin/inventory/" + id, { ...edit, quantity: -1 });
  await app.rejected("PUT", "admin/inventory/" + id, { ...edit, reorder_level: 2.5 });
  await app.rejected("PUT", "admin/inventory/900", edit);
  const writes = await Promise.all([1, 2].map(quantity =>
    app.request("PUT", "admin/inventory/" + id, { ...edit, quantity })));
  assert.deepEqual(writes.map(r => r.status).sort(), [200, 409]);
  const current = await app.ok("GET", "admin/inventory/" + id);
  await app.rejected("DELETE", "admin/inventory/" + id, { confirm: false, version: current.version });
  await app.rejected("DELETE", "admin/inventory/" + id, { confirm: true, version: stock.version }, "admin", 409);
  app.db.seed("cart_item", "buyer_" + id, { cart_id: "buyer", product_id: id, quantity: 1 });
  await app.ok("DELETE", "admin/inventory/" + id, { confirm: true, version: current.version });
  assert.ok(app.db.value("product", id));
  assert.equal(app.db.value("inventory", id), undefined);
  assert.equal((await app.db.collection("cart_item").get()).size, 0);
  const next = await addStock(app, id, stock.quantity, stock.reorder_level);
  assert.ok(next.inventory_id > stock.inventory_id);
  assert.notEqual(next.version, stock.version);
  await app.rejected("PUT", "admin/inventory/" + id, edit, "admin", 409);
});

test("all management endpoints enforce the session and admin role before processing input", async () => {
  const app = shopFixture();
  const endpoints = [["GET", "admin/categories"], ["GET", "admin/inventory/low-stock"]];
  for (const name of ["products", "inventory"]) {
    for (const [method, suffix] of [["GET", ""], ["GET", "/1"], ["POST", ""], ["PUT", "/1"], ["DELETE", "/1"]])
      endpoints.push([method, "admin/" + name + suffix]);
  }
  for (const [method, endpoint] of endpoints) {
    await app.rejected(method, endpoint, {}, null, 401);
    await app.rejected(method, endpoint, {}, "customer", 403);
  }
});
