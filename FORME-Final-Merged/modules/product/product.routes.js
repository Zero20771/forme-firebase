"use strict";

const { productService } = require("./product.service");

function registerProducts(ctx) {
  const products = productService(ctx);
  const { route } = ctx;
  route("get", "/products", "customer", (r) => products.records({ query: r.query }));
  route("get", "/admin/categories", "admin", () => products.categories());
  route("get", "/admin/products", "admin", (r) => products.records({ admin: true, query: r.query }));
  route("get", "/admin/products/:id", "admin", (r) => products.records({ admin: true, id: r.params.id }));
  route("post", "/admin/products", "admin", (r) => products.save(r.body));
  route("put", "/admin/products/:id", "admin", (r) => products.save(r.body, r.params.id));
  route("delete", "/admin/products/:id", "admin", (r) => products.remove(r.params.id, r.body));
}

module.exports = { registerProducts };
