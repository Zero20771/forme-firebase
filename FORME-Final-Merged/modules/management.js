"use strict";

const { registerProducts } = require("./product/product.routes");
const { registerInventory } = require("./inventory/inventory.routes");
const { purchasableStock } = require("./shared");

function registerManagement(context) {
  registerProducts(context);
  registerInventory(context);
}

async function initializeCategories({ db, ref }) {
  const defaults = [
    [1, "Electronics"], [2, "Bags & travel"], [3, "Home & living"],
  ];
  return db.runTransaction(async (t) => {
    const rows = (await t.get(db.collection("category"))).docs;
    let added = 0;
    for (const [id, name] of defaults) {
      if (rows.some((row) => row.id === String(id) || row.data().category_id === id ||
          (row.data().name ?? row.data().category_name) === name)) continue;
      t.create(ref("category", id), { category_id: id, name });
      added++;
    }
    return { added };
  });
}

module.exports = { registerManagement, initializeCategories, purchasableStock };
