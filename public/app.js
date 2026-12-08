const $ = (id) => document.getElementById(id),
  view = $("view");
let user = null,
  promos = [],
  selected = null;
const money = (n) => "RM " + Number(n).toFixed(2),
  esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
async function api(path, method = "GET", body) {
  const r = await fetch("/api" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const d = await r.json();
  if (!r.ok) throw Object.assign(Error(d.error), { status: r.status });
  return d;
}
function msg(t, error = false) {
  $("message").textContent = t;
  $("message").className = t ? "notice " + (error ? "error" : "") : "";
}
async function act(fn) {
  try {
    msg("");
    await fn();
  } catch (e) {
    msg(e.message, true);
  }
}
function go(p) {
  if (location.hash === "#" + p) render();
  else location.hash = p;
}
function heading(t, s) {
  return `<h1>${t}</h1><p class="muted">${s}</p>`;
}
function table(h, r) {
  return `<div class="scroll"><table><thead><tr>${h.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>${r.map((a) => `<tr>${a.map((x) => `<td>${x}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
function line(a, b) {
  return `<div class="line"><span>${a}</span><strong>${b}</strong></div>`;
}
function home() {
  view.innerHTML = `<section class="brand-hero"><div><span class="brand-label">THE EVERYDAY COLLECTION</span><h1>Less, but better.</h1><p>Thoughtfully selected essentials for your everyday lifestyle. Discover simplicity, functionality and style with FORME.</p><button onclick="go('${user ? 'shop' : 'login'}')">${user ? 'Explore collection' : 'Sign in to shop'} →</button></div><div class="brand-art" aria-hidden="true">FORME</div></section><section class="brand-about"><span class="brand-label">OUR PHILOSOPHY</span><h2>Made for everyday living.</h2><p>FORME brings practical, stylish products together in a convenient online shopping experience.</p></section><section class="brand-benefits"><h2>Why FORME?</h2><div class="brand-grid"><article class="brand-card"><h3>Quality products</h3><p>Essentials for everyday needs.</p></article><article class="brand-card"><h3>Exclusive offers</h3><p>Discover promotions and discounts.</p></article><article class="brand-card"><h3>Easy shopping</h3><p>Shop and manage orders conveniently.</p></article></div></section>`;
}
async function render() {
  await act(async () => {
    user = await api("/me");
    $("account").innerHTML = user
      ? `${esc(user.name)} <button class="secondary" onclick="logout()">Sign out</button>`
      : "";
    $("nav").innerHTML =
      user && user.role === "customer"
        ? '<a href="#home">Home</a><a href="#shop">Shop</a><a href="#offers">Offers</a><a href="#history">My orders</a><a href="#cart">Cart</a>'
        : !user ? '<a href="#home">Home</a><a href="#login">Login</a>' : "";
    $("side").hidden = user?.role !== "admin";
    $("side").innerHTML =
      '<small>MANAGEMENT</small><a href="#analytics">Orders & analytics</a><a href="#orders">Order management</a><a href="#promotions">Promotions</a>';
    const route = location.hash || "#home";
    document.querySelectorAll("#nav a, #side a").forEach(a => { if (a.getAttribute("href") === route) a.setAttribute("aria-current", "page"); });
    if (user?.role !== "admin" && route === "#home") { home(); return; }
    if (!user) {
      view.innerHTML = `<form class="panel login" id="login">${heading("Welcome to FORME", "Sign in to your account")}<label>Email<input name="email" type="email" required></label><label>Password<input name="password" type="password" required></label><button>Sign in</button><p><small>Demo: customer@forme.test or admin@forme.test<br>Password: Demo1234!</small></p></form>`;
      $("login").onsubmit = (e) => {
        e.preventDefault();
        act(async () => {
          user = await api(
            "/login",
            "POST",
            Object.fromEntries(new FormData(e.target)),
          );
          go(user.role === "admin" ? "analytics" : "shop");
        });
      };
      return;
    }
    const page = location.hash.slice(1);
    const pages =
      user.role === "admin"
        ? { analytics, orders: () => orders(true), promotions }
        : { shop, offers, cart, checkout, history: () => orders(false) };
    if (user.role === "customer" && /^product\/\d+$/.test(page)) {
      await productDetails(Number(page.split("/")[1]));
      return;
    }
    await (
      pages[page] || pages[user.role === "admin" ? "analytics" : "shop"]
    )();
  });
}
async function logout() {
  await act(async () => {
    await api("/logout", "POST");
    go("login");
  });
}
function productImage(x) {
  const name = String(x.image_url || "");
  return /^\/images\/[a-zA-Z0-9_.-]+\.png$/i.test(name)
    ? name
    : "/images/product-" + Number(x.product_id) + ".png";
}
function picture(x) {
  return `<img class="product-image" src="${esc(productImage(x))}" alt="${esc(x.product_name)}" onerror="this.onerror=null;this.src='/images/placeholder.svg'">`;
}
async function shop() {
    const products = await api('/products');

    view.innerHTML = heading(
        'Everyday essentials',
        'Shop the FORME collection'
    ) + `
        <div class="grid">
            ${products.map(p => `
                <div class="card product-card">

                    <img
                        class="product-image"
                        src="/images/product-${p.product_id}.png"
                        alt="${esc(p.product_name)}"
                        onclick="go('product/${p.product_id}')"
                    >

                    <h2>${esc(p.product_name)}</h2>

                    <strong>${money(p.price)}</strong>

                    <p class="${p.quantity > 0
                        ? 'in-stock'
                        : 'out-of-stock'}">

                        ${p.quantity > 0
                            ? p.quantity + ' in stock'
                            : 'Out of stock'}

                    </p>

                    <div class="product-actions">

                        <button
                            class="detail-button"
                            onclick="go('product/${p.product_id}')">
                            View Details
                        </button>

                        <button
                            onclick="quickOrder(${p.product_id}, this)"
                            ${p.quantity > 0 ? '' : 'disabled'}>

                            ${p.quantity > 0
                                ? 'Order Now'
                                : 'Unavailable'}

                        </button>

                    </div>

                </div>
            `).join('')}
        </div>
    `;
}
async function quickOrder(id, trigger) {
  if ($("quickOrderDialog")) return;
  trigger.disabled = true;
  try {
    const [products, items] = await Promise.all([api("/products"), api("/cart")]);
    if (!trigger.isConnected || $("quickOrderDialog")) return;
    const product = products.find(item => Number(item.product_id) === id);
    const stock = Number(product?.quantity);
    if (!(stock > 0)) throw Error("This product is out of stock.");
    const existing = Number(items.find(item => Number(item.product_id) === id)?.quantity ?? 0);
    const dialog = document.createElement("dialog");
    dialog.id = "quickOrderDialog";
    dialog.className = "quick-order-dialog";
    dialog.setAttribute("aria-labelledby", "quickOrderTitle");
    dialog.innerHTML = `<form>
      <h2 id="quickOrderTitle">${esc(product.product_name)}</h2>
      <label>Quantity<input name="quantity" type="number" min="1" max="${stock}"
        step="1" value="${existing || 1}" required autofocus></label>
      <p class="muted">${stock} available</p>
      <div role="alert"></div>
      <div class="actions">
        <button type="button" class="secondary">Cancel</button>
        <button type="submit">Continue to payment</button>
      </div>
    </form>`;
    const form = dialog.querySelector("form");
    const input = form.elements.quantity;
    const cancel = form.querySelector('[type="button"]');
    const submit = form.querySelector('[type="submit"]');
    const errorMessage = form.querySelector('[role="alert"]');
    cancel.onclick = () => dialog.close();
    dialog.addEventListener("cancel", event => {
      if (submit.disabled) event.preventDefault();
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (trigger.isConnected) trigger.focus();
    }, { once: true });
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled || !input.reportValidity()) return;
      const quantity = input.valueAsNumber;
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > stock) return;
      input.disabled = cancel.disabled = submit.disabled = true;
      errorMessage.textContent = "";
      try {
        if (quantity !== existing) await api("/cart/" + id, "PUT", { quantity });
        dialog.close();
        go("checkout");
      } catch (error) {
        errorMessage.textContent = error.message;
      } finally {
        input.disabled = cancel.disabled = submit.disabled = false;
        if (dialog.open) input.focus();
      }
    };
    document.body.append(dialog);
    dialog.showModal();
  } catch (error) {
    if (trigger.isConnected) msg(error.message, true);
  } finally {
    trigger.disabled = false;
  }
}
async function productDetails(id) {
  const page = location.hash;
  const [products, items] = await Promise.all([api("/products"), api("/cart")]);
  if (location.hash !== page) return;
  const x = products.find((p) => Number(p.product_id) === id);
  if (!x) {
    view.innerHTML =
      '<p>Product not found.</p><a href="#shop">Back to shop</a>';
    return;
  }
  const existing = Number(
    items.find((i) => Number(i.product_id) === id)?.quantity || 0,
  );
  const stock = Number(x.quantity);
  const quantity = existing || (stock > 0 ? 1 : 0);
  const canSave = existing > 0 || stock > 0;
  view.innerHTML = `<p><a href="#shop">← Back to shop</a></p>
    <section class="panel product-detail">${picture(x)}<div>
    <small>FORME COLLECTION · SKU ${id}</small><h1>${esc(x.product_name)}</h1>
    <p class="product-price">${money(x.price)}</p><p>${esc(x.description)}</p>
    <p>${stock} in stock · ${existing} in your cart</p>
    <form id="productForm"><label>Cart quantity<input id="productQty" type="number"
      min="${existing ? 0 : 1}" max="${stock}" step="1" value="${quantity}"
      required ${canSave ? "" : "disabled"}></label>
    <p>Subtotal: <strong id="productSubtotal">${money(x.price * quantity)}</strong></p>
    <div class="actions"><button ${canSave ? "" : "disabled"}>${existing ? "Update cart" : "Add to cart"}</button>
    <a href="#cart">View cart</a></div></form></div></section>`;
  const form = $("productForm"), q = $("productQty"), save = form.querySelector("button");
  q.oninput = () => {
    $("productSubtotal").textContent = money((q.valueAsNumber || 0) * x.price);
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    if (save.disabled) return;
    const n = q.valueAsNumber;
    act(async () => {
      if (!Number.isSafeInteger(n) || n < Number(q.min) || n > stock)
        throw Error("Enter a whole quantity within available stock");
      save.disabled = q.disabled = true;
      try {
        if (n !== existing) await api("/cart/" + id, "PUT", { quantity: n });
        if ($("productForm") !== form || location.hash !== page) return;
        await productDetails(id);
        if (location.hash === page) msg(n ? "Cart updated." : "Item removed.");
      } finally {
        save.disabled = q.disabled = false;
      }
    });
  };
}
async function offers() {
  const p = await api("/promotions");
  view.innerHTML =
    heading(
      "A little more, for less.",
      "Offers across your favourite everyday essentials",
    ) +
    `<div class="hero"><small>WELCOME TO FORME</small><h2>More considered. Less spent.</h2><a href="#shop">Shop the collection</a></div><h2>Available offers</h2><div class="grid">${p.map((x) => `<article class="panel"><h2>${x.percentage}% off</h2><p class="tag">${esc(x.promotion_code)}</p><p>Valid until ${esc(x.expiry_date)}</p><button onclick="copyCode(${x.promotion_id})">Copy code</button></article>`).join("")}</div>`;
  promos = p;
}
async function copyCode(id) {
  await act(async () => {
    await navigator.clipboard.writeText(
      promos.find((p) => p.promotion_id === id).promotion_code,
    );
    msg("Code copied");
  });
}
async function cart() {
  let [items, products] = await Promise.all([api("/cart"), api("/products")]);
  if (location.hash !== "#cart") return;
  const productById = new Map(products.map(product => [Number(product.product_id), product]));
  view.innerHTML = `<h1>Cart</h1>
    <section class="panel cart-panel" aria-label="Shopping cart">
      <div id="cartItems"></div>
      <div class="cart-footer">
        <a href="#shop">Continue shopping</a>
        <div class="cart-totals">
          <p id="cartSubtotal" aria-live="polite"></p>
          <button id="cartCheckout" type="button">Proceed to checkout</button>
        </div>
      </div>
    </section>`;
  const list = $("cartItems"), subtotal = $("cartSubtotal"), checkoutButton = $("cartCheckout");
  let busy = false;

  function renderItems() {
    list.innerHTML = items.map(item => {
      const id = Number(item.product_id);
      const name = esc(item.product_name);
      const quantity = Number(item.quantity);
      const stock = Number(item.stock);
      return `<article class="cart-row" data-product="${id}" tabindex="-1">
        ${picture(productById.get(id) ?? item)}
        <div class="cart-item-info">
          <h2><a href="#product/${id}">${name}</a></h2>
          <p class="muted">${money(item.price)} each</p>
          <div class="cart-quantity">
            <button class="secondary" type="button" data-action="decrease"
              aria-label="Decrease quantity for ${name}" ${quantity <= 1 ? "disabled" : ""}>−</button>
            <span>${quantity}</span>
            <button class="secondary" type="button" data-action="increase"
              aria-label="Increase quantity for ${name}" ${quantity >= stock ? "disabled" : ""}>+</button>
            <button class="secondary cart-delete" type="button" data-action="delete"
              aria-label="Delete ${name} from cart">Delete</button>
          </div>
        </div>
        <strong class="cart-line-total">${money(item.price * quantity)}</strong>
      </article>`;
    }).join("") || "<p>Your cart is empty.</p>";
    const subtotalCents = items.reduce(
      (sum, item) => sum + Math.round(item.price * 100) * item.quantity, 0
    );
    subtotal.innerHTML = `Subtotal <strong>${money(subtotalCents / 100)}</strong>`;
    subtotal.hidden = !items.length;
    checkoutButton.hidden = !items.length;
    checkoutButton.disabled = busy || !items.length;
  }

  checkoutButton.onclick = () => {
    if (!busy && items.length) go("checkout");
  };
  list.onclick = async event => {
    const button = event.target.closest("button[data-action]");
    if (!button || button.disabled || busy) return;
    const id = Number(button.closest("[data-product]").dataset.product);
    const item = items.find(row => Number(row.product_id) === id);
    if (!item) return;
    const action = button.dataset.action;
    const quantity = action === "delete" ? 0
      : Number(item.quantity) + (action === "increase" ? 1 : -1);
    if (action !== "delete" && (quantity < 1 || (action === "increase" && quantity > item.stock))) return;

    busy = true;
    checkoutButton.disabled = true;
    const enabled = list.querySelectorAll("button:not(:disabled)");
    enabled.forEach(control => { control.disabled = true; });
    let updated = false;
    try {
      await api("/cart/" + id, "PUT", { quantity });
      items = items.flatMap(row => row === item ? (quantity ? [{ ...row, quantity }] : []) : [row]);
      updated = true;
      items = await api("/cart");
      if ($("cartItems") === list) msg(quantity ? "Cart quantity updated." : "Item removed.");
    } catch (error) {
      if ($("cartItems") === list) msg(error.message, true);
    } finally {
      busy = false;
      if ($("cartItems") === list) {
        if (updated) {
          renderItems();
          const row = list.querySelector(`[data-product="${id}"]`) || list.querySelector("[data-product]");
          const next = row?.querySelector(`button[data-action="${action}"]:not(:disabled)`);
          (next || row || view.querySelector(".cart-footer a"))?.focus();
        } else {
          enabled.forEach(control => { control.disabled = false; });
          checkoutButton.disabled = !items.length;
          button.focus();
        }
      }
    }
  };
  renderItems();
}

async function checkout() {
  const [items, addresses] = await Promise.all([api('/cart'), api('/addresses')]);
  if (location.hash !== '#checkout') return;
  view.innerHTML = '<p><a href="#cart">← Back to cart</a></p><h1>Checkout</h1>' +
    `<div class="split"><section class="panel"><h2>1. Shipping address</h2><label>Saved delivery address<select id="address">${addresses.map(a => `<option value="${esc(a.address_id)}">${esc(a.recipient_name + ' — ' + a.address_line + ', ' + a.city)}</option>`).join('')}</select></label>${addresses.length ? '' : '<p>No saved delivery address.</p>'}<h2>2. Payment method</h2><p>Simulated payment — no real charge or card details.</p><label><input style="width:auto" type="checkbox" id="confirm" disabled> Confirm simulated payment</label></section><section class="panel"><h2>Your order</h2><div id="checkoutItems"></div><label>Promotion code<input id="code" maxlength="30"></label><div class="actions"><button id="applyPromo" class="secondary">Apply</button><button id="removePromo" class="secondary">Remove</button></div><div id="quote"></div><button id="placeOrder" disabled>Place order</button></section></div>`;
  const code = $('code'), address = $('address'), confirm = $('confirm'),
    placeButton = $('placeOrder'), applyButton = $('applyPromo'), removeButton = $('removePromo'),
    quoteBox = $('quote'), itemBox = $('checkoutItems');
  let quote = null, busy = false, revision = 0;
  const current = () => $('placeOrder') === placeButton;
  const normalized = () => code.value.trim().toUpperCase();
  function renderSummary(rows) {
    itemBox.innerHTML = rows.map(item => line(esc(item.product_name) + ' × ' + item.quantity, money(item.price * item.quantity))).join('') || '<p>Your cart is empty.</p>';
  }
  function sync() {
    confirm.disabled = busy || !quote || !address.value;
    placeButton.disabled = confirm.disabled || !confirm.checked;
    code.disabled = address.disabled = applyButton.disabled = removeButton.disabled = busy;
  }
  function invalidate() {
    revision++;
    quote = null;
    confirm.checked = false;
    quoteBox.textContent = 'Apply or remove the promotion to refresh your total.';
    sync();
  }
  async function refresh() {
    invalidate();
    const version = revision, requested = normalized();
    busy = true; sync();
    try {
      const q = await api('/quote', 'POST', { code: requested });
      if (!current() || version !== revision) return;
      quote = q;
      renderSummary(q.items);
      quoteBox.innerHTML = line('Subtotal', money(q.subtotal)) + line('Discount', money(q.discount)) + line('Total', money(q.total));
      msg('Review your total and confirm simulated payment.');
    } catch (e) {
      if (current()) msg(e.message, true);
    } finally {
      busy = false; if (current()) sync();
    }
  }
  code.oninput = invalidate;
  address.onchange = () => { confirm.checked = false; sync(); };
  confirm.onchange = sync;
  applyButton.onclick = refresh;
  removeButton.onclick = () => { code.value = ''; return refresh(); };
  placeButton.onclick = async () => {
    if (busy || !quote || !confirm.checked || !address.value) return;
    busy = true; sync();
    try {
      const r = await api('/orders', 'POST', {
        code: normalized(), address_id: Number(address.value), confirm: true,
        expected_total_cents: Math.round(quote.total * 100),
        expected_quote: quote.signature
      });
      go('history');
      showPopup('Order Successful!', r.message);
    } catch (e) {
      if (!current()) return;
      if (e.status === 409) {
        await refresh();
        if (current()) msg('Order details changed. Review the updated total and confirm again.', true);
      } else {
        invalidate();
        msg(e.message, true);
      }
    } finally {
      busy = false; if (current()) sync();
    }
  };
  renderSummary(items);
  if (items.length) await refresh();
  else sync();
}
async function orders(admin) {
  const data = await api("/orders");
  view.innerHTML =
    heading(
      admin ? "Order management" : "My orders",
      admin
        ? "Review and fulfil customer orders."
        : "Track deliveries and manage your orders.",
    ) +
    `<div class="split"><section class="panel"><h2>Order history</h2>${data.map((o) => `<div class="line"><div><strong>#FRM-${o.order_id}</strong><br>${esc(o.date)}<br>${money(o.total_amount)} <span class="tag">${esc(o.status)}</span></div><button class="secondary" onclick="detail(${o.order_id})">View</button></div>`).join("") || "No orders yet."}</section><section class="panel" id="detail">Select an order to view details.</section></div>`;
  if (data.length) await detail(data[0].order_id);
}
async function detail(id) {
  await act(async () => {
    const o = await api("/orders/" + id),
      steps = ["Pending", "Processing", "Shipped", "Delivered"],
      next = steps[steps.indexOf(o.status) + 1];
    $("detail").innerHTML =
      `<h2>Order #FRM-${o.order_id}</h2><p>${esc(o.date)} · ${esc(o.status)}</p>${o.status === "Cancelled" ? '<p class="tag">Cancelled — stock restored</p>' : `<div class="timeline">${steps.map((s, i) => `<span class="${i <= steps.indexOf(o.status) ? "done" : ""}">${s}</span>`).join("")}</div>`}<h3>Items in this order</h3>${o.items.map((i) => line(esc(i.product_name) + " × " + i.quantity, money(i.unit_price * i.quantity))).join("")}<h3>Shipping address</h3><p>${esc(o.shipping_address_snapshot)}</p>${o.promotion_code_snapshot ? line("Promotion", esc(o.promotion_code_snapshot) + " (" + Number(o.promotion_percentage_snapshot) + "%)") : ""}${line("Discount", money(o.discount_amount ?? 0))}${line("Total", money(o.total_amount))}<div class="actions">${user.role === "admin" && steps.includes(o.status) && next ? `<button onclick="updateOrder(${id},'${next}')">Mark ${next}</button>` : ""}${["Pending", "Processing"].includes(o.status) ? `<button class="danger" onclick="cancelOrder(${id})">Cancel order</button>` : ""}</div>`;
  });
}
async function updateOrder(id, status) {
    await act(async () => {
        const r = await api(
            '/orders/' + id,
            'PUT',
            { status }
        );
        await orders(true);
        await detail(id);
        showPopup("Order Updated!", r.message);
    });
}
async function cancelOrder(id) {
    if (!confirm('Cancel this order and restore stock?'))
        return;
    await act(async () => {
        const r = await api(
            '/orders/' + id,
            'DELETE'
        );
        await orders(user.role === 'admin');
        await detail(id);
        showPopup("Order Cancelled!", r.message);
    });
}
async function promotions() {
  promos = await api("/promotions");
  view.innerHTML =
    heading("Promotions", "Create offers and manage discount codes.") +
    `<div class="grid"><div class="metric">Active promotions<strong>${promos.filter((p) => p.valid).length}</strong></div><div class="metric">Total promotions<strong>${promos.length}</strong></div></div><section class="panel"><button onclick="editPromo()">+ New promotion</button>${table(
      ["Code", "Discount", "Ends", "Status", "Actions"],
      promos.map((p) => [
        esc(p.promotion_code),
        p.percentage + "%",
        esc(p.expiry_date),
        p.valid ? "Active" : p.is_active ? "Expired" : "Inactive",
        `<div class="actions"><button class="secondary" onclick="editPromo(${p.promotion_id})">Edit</button><button class="danger" onclick="deletePromo(${p.promotion_id})">Delete</button></div>`,
      ]),
    )}</section><section class="panel" id="promoform"></section>`;
  editPromo();
}
function editPromo(id) {
  const p = promos.find((x) => x.promotion_id === id);
  $("promoform").innerHTML =
    `<h2>${p ? "Edit promotion" : "Create promotion"}</h2><form id="pf"><div class="grid"><label>Discount code<input name="promotion_code" required maxlength="30" value="${esc(p?.promotion_code)}"></label><label>Percentage<input name="percentage" type="number" required min="0.01" max="100" step="0.01" value="${p?.percentage ?? ""}"></label><label>Expiry date<input name="expiry_date" type="date" required value="${esc(p?.expiry_date)}"></label></div><button>Save promotion</button> <button type="button" class="secondary" onclick="editPromo()">Reset</button></form>`;
  $("pf").onsubmit = (e) => {
    e.preventDefault();
    act(async () => {
      const r = await api(
        "/promotions" + (p ? "/" + id : ""),
        p ? "PUT" : "POST",
        Object.fromEntries(new FormData(e.target)),
      );
      await promotions();
      showPopup(
    p ? "Promotion Updated!" : "Promotion Created!",
    r.message
);
    });
  };
}
async function deletePromo(id) {
    if (!confirm('Delete or deactivate this promotion?'))
        return;
    await act(async () => {
        const r = await api(
            '/promotions/' + id,
            'DELETE'
        );
        await promotions();
        showPopup("Promotion Removed!", r.message);
    });
}
async function analytics() {
  const today = new Date().toISOString().slice(0, 10);
  view.innerHTML =
    heading(
      "Sales & orders",
      "A clear view of store performance and fulfilment.",
    ) +
    `<form id="range" class="panel"><div class="grid"><label>Start date<input name="start" type="date" required value="${today.slice(0, 4)}-01-01"></label><label>End date<input name="end" type="date" required value="${today}"></label></div><button>Apply range</button></form><div id="stats"></div>`;
  $("range").onsubmit = (e) => {
    e.preventDefault();
    act(loadStats);
  };
  await loadStats();
}
async function loadStats() {
  const d = await api(
    "/analytics?" + new URLSearchParams(new FormData($("range"))),
  );
  const max = Math.max(1, ...d.monthly.map((x) => x.revenue)),
    maxU = Math.max(1, ...d.products.map((x) => Number(x.units)));
  $("stats").innerHTML = `<div class="grid">${[
    ["Revenue", money(d.summary.revenue)],
    ["Completed orders", d.summary.orders],
    ["Average order value", money(d.summary.average)],
  ]
    .map(([k, v]) => `<div class="metric">${k}<strong>${v}</strong></div>`)
    .join(
      "",
    )}</div><div class="split"><section class="panel"><h2>Revenue over time</h2>${d.monthly.map((x) => `<p>${esc(x.month)} · ${money(x.revenue)}</p><div class="bar" style="width:${(x.revenue / max) * 100}%"></div>`).join("") || "No completed orders in this range."}</section><section class="panel"><h2>Best-selling products</h2>${d.products.map((x) => `<p>${esc(x.product_name)} · ${x.units} units</p><div class="bar" style="width:${(x.units / maxU) * 100}%"></div>`).join("") || "No sales yet."}</section></div><a href="#orders">Manage orders →</a>`;
}
window.addEventListener("hashchange", render);
render();

function showPopup(title, message, type = "success") {
    const overlay = document.createElement("div");

    overlay.className = "popup-overlay";

    overlay.innerHTML = `
        <div class="popup-box">
            <div class="popup-icon ${type}">
                ${type === "success" ? "✓" : "✕"}
            </div>

            <h2 class="popup-title"></h2>
            <p class="popup-message"></p>

            <button class="popup-button">OK</button>
        </div>
    `;

    overlay.querySelector(".popup-title").textContent = title;
    overlay.querySelector(".popup-message").textContent = message;

    overlay.querySelector(".popup-button").onclick = function () {
        overlay.remove();
    };

    document.body.appendChild(overlay);
}
