window.FormeInventory = (() => {
  const ui = FormeManagement;
  const limit = 1000000;

  function stockForm(item, products, refresh) {
    if (!item && !products.length) {
      ui.openDialog("Create inventory record", `<p>Every active product already has inventory, or there are no active products yet.</p>
        <a href="#admin-products">Go to Products</a>`);
      return;
    }
    const title = item ? "Update stock" : "Create inventory record";
    const identifier = item ? `<p><strong>${esc(item.product_name)}</strong><br>
      Product #${Number(item.product_id)} · Inventory #${Number(item.inventory_id)}</p>` :
      `<label>Product<select name="product_id" required><option value="">Choose a product</option>${products.map(p =>
        `<option value="${Number(p.product_id)}">${esc(p.product_name)} · #${Number(p.product_id)}</option>`).join("")}</select></label>`;
    ui.openDialog(title, `${identifier}
      <div class="management-fields">
        <label>Stock quantity<input name="quantity" type="number" min="0" max="${limit}" step="1"
          required value="${item ? Number(item.quantity) : ""}"></label>
        <label>Reorder level<input name="reorder_level" type="number" min="0" max="${limit}" step="1"
          required value="${item ? Number(item.reorder_level) : ""}"></label>
      </div><p class="muted">Stock at or below the reorder level appears in the low-stock alert.</p>`,
    item ? "Save stock update" : "Create record", async form => {
      const quantity = form.elements.quantity.valueAsNumber;
      const reorder_level = form.elements.reorder_level.valueAsNumber;
      if (![quantity, reorder_level].every(n => Number.isSafeInteger(n) && n >= 0 && n <= limit))
        throw Error(`Enter whole numbers from 0 to ${limit} for both stock fields.`);
      const payload = { quantity, reorder_level };
      if (item) payload.version = item.version;
      else payload.product_id = Number(form.elements.product_id.value);
      const result = await api(item ? `/admin/inventory/${item.product_id}` : "/admin/inventory", item ? "PUT" : "POST", payload);
      await refresh(result.message);
    });
  }

  function warning(items) {
    const attention = items.filter(i => i.stock_status === "low" || i.stock_status === "out");
    if (!attention.length) return "";
    return `<section class="stock-warning" aria-label="Low-stock alert"><h2>Low-stock alert</h2>
      <ul>${attention.map(i => `<li><div><strong>${esc(i.product_name)}</strong><br>
        ${Number(i.quantity)} available · Reorder level ${Number(i.reorder_level)}</div>
        <button class="secondary" data-update="${Number(i.product_id)}" aria-label="Update stock for ${esc(i.product_name)}">Update stock</button>
        </li>`).join("")}</ul></section>`;
  }

  async function admin() {
    const route = location.hash;
    const dashboard = await api("/admin/inventory");
    if (route !== location.hash) return;
    const { items, stats } = dashboard;
    view.innerHTML = `<section id="inventoryManager">
      <div class="management-heading"><h1>Inventory dashboard</h1>
        <div class="actions"><button class="secondary" data-refresh>Refresh</button><button data-create>+ Create record</button></div></div>
      ${warning(items)}
      ${ui.metrics([["Total stock quantity", stats.total_quantity], ["Low-stock products", stats.low_stock], ["Out of stock", stats.out_of_stock]])}
      <div class="panel"><div class="management-filters">
        <label>Search inventory<input type="search" name="search" maxlength="120" placeholder="Product name, product ID or inventory ID"></label>
        <label>Stock status<select name="status"><option value="">All statuses</option>
          <option value="low">Low stock</option><option value="out">Out of stock</option><option value="in">In stock</option></select></label>
      </div><p class="management-count" aria-live="polite"></p><div class="scroll"></div></div></section>`;
    const panel = $("inventoryManager");
    function draw() {
      const query = panel.querySelector("[name=search]").value.trim().toLowerCase();
      const status = panel.querySelector("[name=status]").value;
      const rows = items.filter(i => (!status || i.stock_status === status) &&
        (String(i.product_name).toLowerCase().includes(query) || String(i.product_id).includes(query) || String(i.inventory_id).includes(query)));
      panel.querySelector(".management-count").textContent = `${rows.length} of ${items.length} records`;
      panel.querySelector(".scroll").innerHTML = rows.length ? `<table><thead><tr><th>Inventory ID</th><th>Product / ID</th>
        <th>Quantity</th><th>Reorder level</th><th>Stock status</th><th>Actions</th></tr></thead><tbody>
        ${rows.map(i => `<tr class="${i.stock_status === "low" ? "inventory-low" : i.stock_status === "out" ? "inventory-out" : ""}">
          <td>#${Number(i.inventory_id)}</td><td><strong>${esc(i.product_name)}</strong><br>
          <small>#${Number(i.product_id)}${i.is_active === false ? " · Inactive" : ""}</small></td>
          <td>${Number(i.quantity)}</td><td>${Number(i.reorder_level)}</td><td>${ui.badge(i)}</td>
          <td><div class="management-actions"><button class="secondary" data-update="${Number(i.product_id)}">Update stock</button>
          <button class="danger" data-delete="${Number(i.product_id)}">Delete</button></div></td></tr>`).join("")}
        </tbody></table>` : "<p>No inventory records match your filters.</p>";
    }
    async function refresh(message) {
      if (!panel.isConnected || location.hash !== route) return;
      try {
        await admin();
        if (location.hash === route) msg(message);
      } catch (e) {
        if (location.hash === route) msg(`${message}. Refresh the dashboard to see the latest data. ${e.message}`, true);
      }
    }
    panel.oninput = draw;
    panel.onclick = event => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.hasAttribute("data-refresh")) return ui.action(button, () => refresh("Stock refreshed."));
      if (button.hasAttribute("data-create")) {
        return ui.action(button, async () => {
          const products = await api("/admin/products");
          if (panel.isConnected && route === location.hash)
            stockForm(null, products.filter(p => !p.has_inventory && p.is_active !== false), refresh);
        });
      }
      if (button.hasAttribute("data-update")) {
        const item = items.find(i => i.product_id === Number(button.dataset.update));
        stockForm(item, [], refresh);
      }
      if (button.hasAttribute("data-delete")) {
        const item = items.find(i => i.product_id === Number(button.dataset.delete));
        if (confirm(`Delete inventory #${item.inventory_id} for “${item.product_name}”? This product will be unavailable for purchase.`)) {
          ui.action(button, async () => {
            const result = await api(`/admin/inventory/${item.product_id}`, "DELETE", { confirm: true, version: item.version });
            await refresh(result.message);
          });
        }
      }
    };
    draw();
  }

  return { admin };
})();
