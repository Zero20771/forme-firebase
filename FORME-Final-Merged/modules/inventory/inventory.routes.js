"use strict";

const { inventoryService } = require("./inventory.service");

function registerInventory(ctx) {
  const inventory = inventoryService(ctx);
  const { route } = ctx;
  const path = "/admin/inventory";
  route("get", path, "admin", (r) => inventory.dashboard(r.query));
  route("get", path + "/low-stock", "admin", async () =>
    (await inventory.dashboard()).items.filter((row) => row.quantity <= row.reorder_level));
  route("get", path + "/:id", "admin", (r) => inventory.get(r.params.id));
  route("post", path, "admin", (r) => inventory.create(r.body));
  route("put", path + "/:id", "admin", (r) => inventory.update(r.params.id, r.body));
  route("delete", path + "/:id", "admin", (r) => inventory.remove(r.params.id, r.body));
}

module.exports = { registerInventory };
