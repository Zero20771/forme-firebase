"use strict";

const {
  positiveId, stockStatus, allocateId, keepId, related, requireConfirmation,
} = require("../shared");

function stockInput(body, fail) {
  const values = {};
  for (const [field, label] of [["quantity", "Quantity"], ["reorder_level", "Reorder level"]]) {
    const value = body?.[field];
    if (!Number.isSafeInteger(value) || value < 0 || value > 1000000)
      fail(label + " must be a whole number from 0 to 1000000");
    values[field] = value;
  }
  return values;
}

// updateTime changes on checkout, cancellation, edits and delete/recreate.
// Keeping nanoseconds avoids losing precision in a JavaScript Date.
function versionOf(doc) {
  return doc.updateTime.seconds + "." + String(doc.updateTime.nanoseconds).padStart(9, "0");
}

function checkVersion(doc, version, fail) {
  if (typeof version !== "string" || version !== versionOf(doc))
    fail("Stock changed since you opened this record. Reload it and review the current stock.", 409);
}

function displayRow(doc, product) {
  const stock = doc.data();
  return { ...stock, product_name: product?.product_name ?? "Missing product",
    is_active: !!product && product.is_active !== false,
    stock_status: stockStatus(stock.quantity, stock.reorder_level), version: versionOf(doc) };
}

function inventoryService(ctx) {
  const { db, ref, col, read, list, fail } = ctx;

  async function dashboard(query = {}) {
    return db.runTransaction(async (t) => {
      const [inventory, products] = await Promise.all([
        t.get(col("inventory")), list(col("product"), t),
      ]);
      const names = new Map(products.map((p) => [p.product_id, p]));
      const stats = { total_quantity: 0, low_stock: 0, out_of_stock: 0 };
      const search = String(query.q ?? "").trim().toLowerCase();
      const items = [];
      for (const doc of inventory.docs) {
        const row = displayRow(doc, names.get(doc.data().product_id));
        stats.total_quantity += row.quantity;
        if (row.stock_status === "out") stats.out_of_stock++;
        if (row.stock_status === "low") stats.low_stock++;
        if (query.status && row.stock_status !== query.status) continue;
        if (search && ![row.inventory_id, row.product_id, row.product_name]
          .some((value) => String(value).toLowerCase().includes(search))) continue;
        items.push(row);
      }
      return { items: items.sort((a, b) => a.inventory_id - b.inventory_id), stats };
    }, { readOnly: true });
  }

  async function get(id) {
    const pid = positiveId(id, fail);
    return db.runTransaction(async (t) => {
      const doc = await t.get(ref("inventory", pid));
      if (!doc.exists) fail("Inventory record not found", 404);
      return displayRow(doc, await read("product", pid, t));
    }, { readOnly: true });
  }

  async function create(body) {
    const pid = positiveId(body?.product_id, fail);
    const values = stockInput(body, fail);
    return db.runTransaction(async (t) => {
      const product = await read("product", pid, t);
      if (!product) fail("Product not found", 404);
      if (product.is_active === false) fail("Select an active product", 409);
      const target = ref("inventory", pid);
      const [atKey, assigned] = await Promise.all([
        t.get(target), list(col("inventory").where("product_id", "==", pid).limit(1), t),
      ]);
      if (atKey.exists || assigned.length) fail("An inventory record already exists for this product", 409);
      const counter = await allocateId(ctx, t, "inventory");
      counter.write();
      t.create(target, { inventory_id: counter.id, product_id: pid, ...values });
      return { inventory_id: counter.id, product_id: pid, message: "Inventory record created" };
    });
  }

  async function update(id, body) {
    const pid = positiveId(id, fail);
    const values = stockInput(body, fail);
    return db.runTransaction(async (t) => {
      const target = ref("inventory", pid);
      const doc = await t.get(target);
      if (!doc.exists) fail("Inventory record not found", 404);
      checkVersion(doc, body.version, fail);
      t.update(target, values);
      return { inventory_id: doc.data().inventory_id, product_id: pid, message: "Stock updated" };
    });
  }

  async function remove(id, body) {
    const pid = positiveId(id, fail);
    requireConfirmation(body, fail);
    return db.runTransaction(async (t) => {
      const target = ref("inventory", pid);
      const doc = await t.get(target);
      if (!doc.exists) fail("Inventory record not found", 404);
      checkVersion(doc, body.version, fail);
      const history = await list(col("order_item").where("product_id", "==", pid), t);
      const orderIds = [...new Set(history.map((item) => item.order_id))];
      const orders = await Promise.all(orderIds.map((orderId) => read("orders", orderId, t)));
      for (const order of orders) {
        if (!order || !["Shipped", "Delivered", "Cancelled"].includes(order.status))
          fail("Inventory is required for a cancellable order or an unresolved order reference", 409);
      }
      const cart = await related(ctx, t, "cart_item", pid);
      const iid = doc.data().inventory_id;
      const keepInventory = await keepId(ctx, t, "inventory", iid);
      keepInventory();
      for (const d of cart) t.delete(d.ref);
      t.delete(target);
      return { inventory_id: iid, product_id: pid, message: "Inventory deleted. Product is unavailable for purchase." };
    });
  }

  return { dashboard, get, create, update, remove };
}

module.exports = { inventoryService };
