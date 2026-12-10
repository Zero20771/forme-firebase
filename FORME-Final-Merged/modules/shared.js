"use strict";

function positiveId(value, fail) {
  if (typeof value === "string" && /^[1-9]\d{0,15}$/.test(value))
    value = Number(value);
  if (!Number.isSafeInteger(value) || value <= 0)
    fail("Expected a positive numeric ID");
  return value;
}

function validInventory(productId, stock) {
  return !!stock && stock.product_id === productId &&
    Number.isSafeInteger(stock.inventory_id) && stock.inventory_id > 0 &&
    Number.isSafeInteger(stock.quantity) && stock.quantity >= 0 &&
    Number.isSafeInteger(stock.reorder_level) && stock.reorder_level >= 0;
}

function purchasableStock(product, stock) {
  return product && product.is_active !== false && validInventory(product.product_id, stock)
    ? stock.quantity : 0;
}

function stockStatus(quantity, reorderLevel) {
  if (quantity === 0) return "out";
  return quantity <= reorderLevel ? "low" : "in";
}

// Imported seed documents can predate counters. Only the highest indexed value
// from each relevant collection is needed, even when there are many order items.
async function allocateId(ctx, t, type) {
  const field = type + "_id";
  const collections = type === "product"
    ? ["product", "inventory", "order_item", "cart_item", "product_category"]
    : ["inventory", "order_item"];
  const maxima = await Promise.all(collections.map(async (name) => {
    const rows = await ctx.list(ctx.col(name).orderBy(field, "desc").limit(1), t);
    return rows.length ? positiveId(rows[0][field], ctx.fail) : 0;
  }));
  return ctx.next(type, t, Math.max(...maxima));
}

// Preserve an old seed ID even if its last document is physically deleted
// before the first call to allocateId. Defer writes until all reads finish.
async function keepId(ctx, t, type, id) {
  const target = ctx.ref("counters", type);
  const snap = await t.get(target);
  const old = snap.exists ? snap.data().value : 0;
  if (!Number.isSafeInteger(old) || old < 0)
    ctx.fail("Invalid " + type + " counter", 409);
  return () => { if (old < id) t.set(target, { value: id }, { merge: true }); };
}

async function related(ctx, t, collection, productId) {
  return (await t.get(ctx.col(collection).where("product_id", "==", productId))).docs;
}

function requireConfirmation(body, fail) {
  if (body?.confirm !== true) fail("Please confirm this action");
}

module.exports = {
  positiveId, validInventory, purchasableStock, stockStatus,
  allocateId, keepId, related, requireConfirmation,
};
