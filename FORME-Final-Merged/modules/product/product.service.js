"use strict";

const {
  positiveId, validInventory, stockStatus, allocateId, keepId, related, requireConfirmation,
} = require("../shared");

function textField(value, label, max, fail) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    fail(label + " must contain 1 to " + max + " characters");
  return value.trim();
}

function imageUrl(value, fail) {
  if (value === undefined || value === "") return "";
  if (typeof value !== "string" || value.length > 500 || /[\s\\]/.test(value))
    fail("Enter a local image path or a valid HTTPS image URL (up to 500 characters)");
  if (/^\/?images\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:png|jpe?g|webp|gif)$/i.test(value))
    return "/" + value.replace(/^\//, "");
  let url;
  try { url = new URL(value); } catch { /* Report the field error below. */ }
  if (!/^https:\/\//i.test(value) || !url?.hostname || url.username || url.password)
    fail("Use a local image path or an HTTPS image URL without credentials");
  return value;
}

function productInput(body, fail) {
  const product_name = textField(body?.product_name, "Product name", 120, fail);
  const description = textField(body?.description, "Description", 2000, fail);
  let price = body.price;
  if (typeof price === "string" && /^\d{1,6}(\.\d{1,2})?$/.test(price.trim()))
    price = Number(price.trim());
  if (!Number.isFinite(price) || price <= 0 || price > 999999.99 || Number(price.toFixed(2)) !== price)
    fail("Enter a price from 0.01 to 999999.99 with at most two decimal places");
  const ids = body.category_ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 20 ||
      !ids.every((id) => Number.isSafeInteger(id) && id > 0) ||
      new Set(ids).size !== ids.length) fail("Select 1 to 20 distinct categories");
  const fields = { product_name, description, price };
  if (Object.hasOwn(body, "image_url")) fields.image_url = imageUrl(body.image_url, fail);
  return { fields, ids };
}

async function categories(ctx, t) {
  const rows = await ctx.list(ctx.col("category"), t);
  return rows.map((row) => ({
    category_id: row.category_id, category_name: row.name ?? row.category_name,
  })).filter((row) => Number.isSafeInteger(row.category_id) && row.category_id > 0 &&
    typeof row.category_name === "string" && row.category_name.trim())
    .sort((a, b) => a.category_name.localeCompare(b.category_name));
}

function productService(ctx) {
  const { db, col, ref, read, list, fail } = ctx;

  // Read all four collections at one snapshot. This keeps the array contract
  // used by the shop and avoids a separate inventory request for every card.
  async function records({ admin = false, query = {}, id } = {}) {
    const recordId = id === undefined ? undefined : positiveId(id, fail);
    const search = String(query.q ?? "").trim().toLowerCase();
    const categoryId = query.category_id === undefined ? null : positiveId(query.category_id, fail);
    return db.runTransaction(async (t) => {
      const [products, stocks, links, choices] = await Promise.all([
        recordId ? read("product", recordId, t).then((p) => p ? [p] : []) : list(col("product"), t),
        recordId ? t.get(ref("inventory", recordId)).then((s) => s.exists ? [s] : []) :
          t.get(col("inventory")).then((s) => s.docs),
        list(recordId ? col("product_category").where("product_id", "==", recordId) : col("product_category"), t),
        categories(ctx, t),
      ]);
      if (recordId && !products.length) fail("Product not found", 404);
      const byProduct = new Map(stocks.map((s) => [s.id, s.data()]));
      const byCategory = new Map(choices.map((c) => [c.category_id, c]));
      const assignments = new Map();
      for (const link of links) {
        if (!byCategory.has(link.category_id)) continue;
        if (!assignments.has(link.product_id)) assignments.set(link.product_id, new Map());
        assignments.get(link.product_id).set(link.category_id, byCategory.get(link.category_id));
      }
      const result = [];
      for (const p of products) {
        const active = p.is_active !== false;
        if (!active && !admin) continue;
        const stock = byProduct.get(String(p.product_id));
        const hasStockRecord = validInventory(p.product_id, stock);
        const quantity = hasStockRecord ? stock.quantity : 0;
        const reorder = hasStockRecord ? stock.reorder_level : null;
        const assigned = assignments.get(p.product_id) || new Map();
        if (categoryId && !assigned.has(categoryId)) continue;
        if (search && ![p.product_name, p.description, admin ? p.product_id : ""]
          .some((v) => String(v ?? "").toLowerCase().includes(search))) continue;
        const available = active && quantity > 0;
        if ((query.availability === "available" && !available) ||
            (query.availability === "unavailable" && available)) continue;
        result.push({ ...p, is_active: active, categories: [...assigned.values()],
          has_inventory: hasStockRecord, quantity, reorder_level: reorder,
          stock_status: stockStatus(quantity, reorder) });
      }
      return recordId ? result[0] : result.sort((a, b) => a.product_id - b.product_id);
    }, { readOnly: true });
  }

  async function save(body, id) {
    const editing = id !== undefined;
    if (!editing) requireConfirmation(body, fail);
    const productId = editing ? positiveId(id, fail) : null;
    const { fields, ids } = productInput(body, fail);
    return db.runTransaction(async (t) => {
      if (editing) {
        const old = await read("product", productId, t);
        if (!old) fail("Product not found", 404);
        if (old.is_active === false) fail("This product has been deactivated", 409);
      }
      const choices = await categories(ctx, t);
      const known = new Set(choices.map((c) => c.category_id));
      if (!ids.every((categoryId) => known.has(categoryId))) fail("A selected category does not exist");
      const counter = editing ? null : await allocateId(ctx, t, "product");
      const pid = editing ? productId : counter.id;
      const oldLinks = editing ? await related(ctx, t, "product_category", pid) : [];
      const links = new Map(ids.map((cid) => [pid + "_" + cid, { product_id: pid, category_id: cid }]));
      if (editing) t.update(ref("product", pid), fields);
      else {
        counter.write();
        t.create(ref("product", pid), { product_id: pid, image_url: "", ...fields, is_active: true });
      }
      for (const doc of oldLinks) {
        if (!links.has(doc.id)) t.delete(doc.ref);
      }
      for (const [key, data] of links) t.set(ref("product_category", key), data);
      return { product_id: pid, message: editing ? "Product updated" : "Product created" };
    });
  }

  async function remove(id, body) {
    const pid = positiveId(id, fail);
    requireConfirmation(body, fail);
    return db.runTransaction(async (t) => {
      if (!await read("product", pid, t)) fail("Product not found", 404);
      const history = await list(col("order_item").where("product_id", "==", pid).limit(1), t);
      const cart = await related(ctx, t, "cart_item", pid);
      if (history.length) {
        t.update(ref("product", pid), { is_active: false });
      } else {
        const links = await related(ctx, t, "product_category", pid);
        const stock = await read("inventory", pid, t);
        const keepProduct = await keepId(ctx, t, "product", pid);
        const keepInventory = stock ? await keepId(ctx, t, "inventory", stock.inventory_id) : null;
        keepProduct();
        if (stock) {
          keepInventory();
          t.delete(ref("inventory", pid));
        }
        for (const d of links) t.delete(d.ref);
        t.delete(ref("product", pid));
      }
      for (const d of cart) t.delete(d.ref);
      return { product_id: pid, message: history.length ? "Product deactivated. Order history retained." : "Product deleted" };
    });
  }

  return { records, categories: () => categories(ctx), save, remove };
}

module.exports = { productService };
