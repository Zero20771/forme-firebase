window.FormeProduct = (() => {
  const ui = FormeManagement;
  const localImage = /^\/?images\/[a-z0-9_-][a-z0-9_.-]*\.(?:png|jpe?g|webp|gif)$/i;

  function imagePath(value) {
    if (localImage.test(value)) return "/" + value.replace(/^\//, "");
    if (!/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return "";
    try {
      const url = new URL(value);
      return url.hostname && !url.password && !url.username ? url.href : "";
    } catch {
      return "";
    }
  }

  function preferredImage(product) {
    // The original catalogue used product-ID filenames. An explicit blank selects the new placeholder.
    return product.image_url ?? `/images/product-${Number(product.product_id)}.png`;
  }

  function picture(product) {
    const src = imagePath(preferredImage(product)) || "/images/placeholder.png";
    return `<img class="product-image" src="${esc(src)}" alt="${esc(product.product_name)}"
      referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='/images/placeholder.png'">`;
  }

  function categoryNames(product) {
    return (product.categories || []).map(c => c.category_name).join(", ") || "Uncategorised";
  }

  function filters(categories, customer = false) {
    const options = categories.map(c => `<option value="${Number(c.category_id)}">${esc(c.category_name)}</option>`);
    return `<div class="management-filters">
      <label>Search products<input name="search" type="search" maxlength="120" placeholder="Name or description"></label>
      <label>Category<select name="category"><option value="">All categories</option>${options.join("")}</select></label>
      ${customer ? `<label>Availability<select name="stock"><option value="">All products</option>
        <option value="available">Available to buy</option><option value="low">Low stock</option>
        <option value="out">Out of stock</option></select></label>` : ""}</div>`;
  }

  function matching(products, panel) {
    const query = panel.querySelector("[name=search]").value.trim().toLowerCase();
    const category = panel.querySelector("[name=category]").value;
    const stock = panel.querySelector("[name=stock]")?.value;
    return products.filter(p => {
      const matchesText = `${p.product_name} ${p.description} ${p.product_id}`.toLowerCase().includes(query);
      const matchesCategory = !category || p.categories?.some(c => String(c.category_id) === category);
      const matchesStock = !stock || (stock === "available" ? p.quantity > 0 : p.stock_status === stock);
      return matchesText && matchesCategory && matchesStock;
    });
  }

  function details(product) {
    ui.openDialog(product.product_name, `<div class="management-detail">
      ${picture(product)}<div><small>Product #${Number(product.product_id)}</small>
      <p class="product-price">${money(product.price)}</p><p>${esc(product.description)}</p>
      <p>${esc(categoryNames(product))}</p><p>${product.is_active === false ? "Inactive" : ui.badge(product)}</p>
      <p>${Number(product.quantity)} units available</p></div></div>`);
  }

  async function catalogue({ preview = false } = {}) {
    const route = location.hash;
    const products = (await api(preview ? "/admin/products" : "/products")).filter(p => p.is_active !== false);
    if (route !== location.hash) return;
    const categories = new Map();
    products.forEach(p => (p.categories || []).forEach(c => categories.set(c.category_id, c)));
    view.innerHTML = `<h1>Everyday essentials</h1><p class="muted">Shop the FORME collection</p>
      <section class="catalogue">${filters([...categories.values()], true)}
      <p class="management-count" aria-live="polite"></p><div class="grid"></div></section>`;
    const panel = view.querySelector(".catalogue");
    function draw() {
      const rows = matching(products, panel);
      panel.querySelector(".management-count").textContent = `${rows.length} ${rows.length === 1 ? "product" : "products"}`;
      panel.querySelector(".grid").innerHTML = rows.map(p => {
        const id = Number(p.product_id);
        const photo = picture(p);
        return `<article class="card product-card" data-id="${id}">
          ${preview ? photo : `<a href="#product/${id}">${photo}</a>`}
          <h2>${esc(p.product_name)}</h2><p class="muted catalogue-description">${esc(p.description)}</p>
          <strong>${money(p.price)}</strong><p>${ui.badge(p)}${p.quantity ? ` · ${Number(p.quantity)} available` : ""}</p>
          <div class="product-actions"><button class="detail-button" data-action="view">View details</button>
          ${preview ? "" : `<button data-action="order" ${p.quantity > 0 ? "" : "disabled"}>${p.quantity > 0 ? "Order now" : "Unavailable"}</button>`}
          </div></article>`;
      }).join("") || "<p>No products match your filters.</p>";
    }
    panel.oninput = draw;
    panel.onclick = event => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;
      const id = Number(button.closest("[data-id]").dataset.id);
      if (button.dataset.action === "order") quickOrder(id, button);
      else if (preview) details(products.find(p => Number(p.product_id) === id));
      else location.hash = `product/${id}`;
    };
    draw();
  }

  function edit(product, categories, refresh) {
    const editing = Boolean(product);
    const selected = new Set((product?.categories || []).map(c => c.category_id));
    const categoryBoxes = categories.map(c =>
      `<label><input type="checkbox" name="category_ids" value="${Number(c.category_id)}"
      ${selected.has(c.category_id) ? "checked" : ""}>${esc(c.category_name)}</label>`).join("");
    ui.openDialog(editing ? `Edit product #${product.product_id}` : "Add product", `
      <label>Product name<input name="product_name" required maxlength="120" value="${esc(product?.product_name)}"></label>
      <label>Price (RM)<input name="price" type="text" inputmode="decimal" required maxlength="9"
        placeholder="0.00" value="${editing ? esc(product.price) : ""}"></label>
      <label>Description<textarea name="description" required maxlength="2000" rows="4">${esc(product?.description)}</textarea></label>
      <fieldset class="management-categories"><legend>Categories (select at least one)</legend>${categoryBoxes ||
        "<p>Initialise demonstration categories with <code>node server.js --categories</code> and refresh this page.</p>"}</fieldset>
      <label>Image URL (optional)<input name="image_url" maxlength="500" value="${esc(product ? preferredImage(product) : "")}"
        placeholder="/images/example.png or https://…"></label>`,
    editing ? "Save changes" : "Create product", async form => {
      const data = new FormData(form);
      const product_name = data.get("product_name").trim();
      const description = data.get("description").trim();
      const price = data.get("price").trim();
      const image_url = data.get("image_url").trim();
      const category_ids = data.getAll("category_ids").map(Number);
      if (!product_name || !description) throw Error("Enter a product name and description.");
      if (!/^\d+(?:\.\d{1,2})?$/.test(price) || !(Number(price) > 0 && Number(price) <= 999999.99))
        throw Error("Enter a price from RM 0.01 to RM 999999.99, with up to two decimal places.");
      if (!category_ids.length || category_ids.length > 20) throw Error("Select between 1 and 20 categories.");
      if (image_url && !imagePath(image_url)) throw Error("Use an HTTPS image URL or an image file under /images/.");
      if (!editing && !confirm(`Create “${product_name}” at ${money(price)}?`)) return false;
      const result = await api(editing ? `/admin/products/${product.product_id}` : "/admin/products",
        editing ? "PUT" : "POST", { product_name, description, price: Number(price), category_ids, image_url, ...(!editing && { confirm: true }) });
      await refresh(result.message);
    });
  }

  async function admin() {
    const route = location.hash;
    const [products, categories] = await Promise.all([api("/admin/products"), api("/admin/categories")]);
    if (route !== location.hash) return;
    view.innerHTML = `<div class="management-heading"><h1>Product dashboard</h1>
      <button type="button" data-create>+ Add product</button></div>
      ${ui.metrics([["Total products", products.length], ["Active listings", products.filter(p => p.is_active !== false).length],
        ["Low-stock products", products.filter(p => p.stock_status === "low").length]])}
      <section class="panel" id="productManager">${filters(categories)}
      <p class="management-count" aria-live="polite"></p><div class="scroll"></div></section>`;
    const panel = $("productManager");
    const draw = () => {
      const rows = matching(products, panel);
      panel.querySelector(".management-count").textContent = `${rows.length} of ${products.length} products`;
      panel.querySelector(".scroll").innerHTML = rows.length ? `<table><thead><tr><th>Product / ID</th><th>Categories</th><th>Price</th>
        <th>Quantity</th><th>Availability</th><th>Actions</th></tr></thead><tbody>${rows.map(p => {
        const disabled = p.is_active === false ? "disabled" : "";
        return `<tr data-id="${Number(p.product_id)}"><td><strong>${esc(p.product_name)}</strong><br><small>#${Number(p.product_id)}</small></td>
          <td>${esc(categoryNames(p))}</td><td>${money(p.price)}</td><td>${p.has_inventory ? Number(p.quantity) : "—"}</td>
          <td>${p.is_active === false ? "Inactive" : p.has_inventory ? ui.badge(p) : "Awaiting inventory"}</td>
          <td><div class="management-actions"><button class="secondary" data-action="view">View</button>
          <button class="secondary" data-action="edit" ${disabled}>Edit</button>
          <button class="danger" data-action="delete" ${disabled}>Delete</button></div></td></tr>`;
      }).join("")}</tbody></table>` : "<p>No products match your filters.</p>";
    };
    async function refresh(message) {
      if (!panel.isConnected || location.hash !== route) return;
      try {
        await admin();
        if (location.hash === route) msg(message);
      } catch (e) {
        if (location.hash === route) msg(`${message}. Refresh the dashboard to see the latest data. ${e.message}`, true);
      }
    }
    view.querySelector("[data-create]").onclick = () => edit(null, categories, refresh);
    panel.oninput = draw;
    panel.onclick = event => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      const product = products.find(p => Number(p.product_id) === Number(button.closest("tr").dataset.id));
      if (button.dataset.action === "view") details(product);
      if (button.dataset.action === "edit") edit(product, categories, refresh);
      if (button.dataset.action === "delete" && confirm(`Delete “${product.product_name}”? Products used in an order will be deactivated. Other products and their inventory will be removed.`)) {
        ui.action(button, async () => {
          const result = await api(`/admin/products/${product.product_id}`, "DELETE", { confirm: true });
          await refresh(result.message);
        });
      }
    };
    draw();
  }

  return { admin, catalogue, picture, categoryNames };
})();
