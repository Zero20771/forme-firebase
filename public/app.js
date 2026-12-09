const $ = (id) => document.getElementById(id),
  view = $("view");
let user = null,
  promos = [],
  selected = null;
let cartProducts = [];
let selectedCartIds = [];
let selectedAddressId = "";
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
      ? `<span>${esc(user.username || user.name)}</span> <button class="secondary" onclick="logout()">Sign out</button>`
      : "";
    $("nav").innerHTML =
      user && user.role === "customer"
        ? '<a href="#home">Home</a><a href="#shop">Shop</a><a href="#offers">Offers</a><a href="#history">My orders</a><a href="#cart">Shopping Cart</a><div class="nav-dropdown"><a href="#profile" class="nav-account">My Account</a><div class="nav-submenu"><a href="#profile">My Profile</a><a href="#address">Address</a></div></div>'
        : !user ? '<a href="#home">Home</a><a href="#login">Login</a>' : "";
    $("side").hidden = user?.role !== "admin";
    $("side").innerHTML =
      '<small>MANAGEMENT</small><a href="#analytics">Orders & analytics</a><a href="#orders">Order management</a><a href="#promotions">Promotions</a>';
    const route = location.hash || "#home";
    document.querySelectorAll("#nav a, #side a").forEach(a => { if (a.getAttribute("href") === route) a.setAttribute("aria-current", "page"); });
    if (user?.role !== "admin" && route === "#home") { home(); return; }
    if (!user) {
      view.innerHTML = `<form class="panel login" id="login">${heading("Welcome to FORME", "Sign in to your account")}<label>Email<input name="email" type="email" required></label><label>Password<input name="password" type="password" required></label><button>Sign in</button><p>New customer? <a href="#" onclick="showRegister(); return false;">Create an account</a></p><p><small>Demo: customer@forme.test or admin@forme.test<br>Password: Demo1234!</small></p></form>`;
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
        : {
            shop,
            offers,
            cart,
            checkout,
            history: () => orders(false),
            profile: customerProfile,
            address: customerAddresses,
          };
    if (user.role === "customer" && /^product\/\d+$/.test(page)) {
      await productDetails(Number(page.split("/")[1]));
      return;
    }
    await (
      pages[page] || pages[user.role === "admin" ? "analytics" : "shop"]
    )();
  });
}

function showRegister() {
  view.innerHTML = `<form class="panel login" id="register">
    ${heading("Create your account", "Verify your email before creating your FORME account")}
    <label>First name<input name="first_name" maxlength="50" required></label>
    <label>Last name<input name="last_name" maxlength="50" required></label>
    <label>Email<input name="email" id="registerEmail" type="email" autocomplete="email" required></label>
    <div class="actions"><button type="button" class="secondary" id="sendCode">Check Email & Send Code</button><span id="emailStatus" class="muted"></span></div>
    <div id="otpSection" hidden>
      <label>6-digit verification code<input id="otpCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}"></label>
      <button type="button" class="secondary" id="verifyCode">Verify Email</button>
    </div>
    <p id="verifiedStatus" class="muted" aria-live="polite">Email not verified yet.</p>
    <label>Password<input name="password" type="password" minlength="6" maxlength="128" required></label>
    <label>Confirm password<input name="confirm_password" type="password" minlength="6" maxlength="128" required></label>
    <button type="submit" id="registerButton" disabled>Register</button>
    <p>Already have an account? <a href="#" onclick="render(); return false;">Sign in</a></p>
  </form>`;

  let verifiedEmail = "";
  const emailInput = $("registerEmail");
  const resetVerification = () => {
    verifiedEmail = "";
    $("otpSection").hidden = true;
    $("verifiedStatus").textContent = "Email not verified yet.";
    $("registerButton").disabled = true;
    $("emailStatus").textContent = "";
  };
  emailInput.addEventListener("input", resetVerification);

  $("sendCode").onclick = () => act(async () => {
    const email = emailInput.value.trim().toLowerCase();
    if (!emailInput.checkValidity()) throw Error("Please enter a valid email address");
    resetVerification();
    const result = await api("/register/send-code", "POST", { email });
    $("otpSection").hidden = false;
    $("emailStatus").textContent = result.message;
    $("otpCode").focus();
  });

  $("verifyCode").onclick = () => act(async () => {
    const email = emailInput.value.trim().toLowerCase();
    const result = await api("/register/verify-code", "POST", {
      email,
      code: $("otpCode").value.trim(),
    });
    verifiedEmail = email;
    $("verifiedStatus").textContent = "✓ " + result.message;
    $("verifiedStatus").style.color = "#18794e";
    $("registerButton").disabled = false;
  });

  $("register").onsubmit = (e) => {
    e.preventDefault();
    act(async () => {
      const data = Object.fromEntries(new FormData(e.target));
      data.email = data.email.trim().toLowerCase();
      if (data.email !== verifiedEmail)
        throw Error("Please verify the email address you entered");
      if (data.password !== data.confirm_password)
        throw Error("Passwords do not match");
      delete data.confirm_password;
      await api("/register", "POST", data);
      user = await api("/login", "POST", {
        email: data.email,
        password: data.password,
      });
      go("shop");
      showPopup("Welcome to FORME!", "Your customer account has been created.");
    });
  };
}

async function customerProfile() {
  const profile = await api("/customer/profile");
  view.innerHTML =
    heading("My Account", "Manage your personal information and account details") +
    `<div class="account-layout">
      <aside class="account-menu panel">
        <h3>My Account</h3>
        <a class="active" href="#profile">My Profile</a>
        <a href="#address">Address</a>
      </aside>
      <section class="account-content">
        <form class="panel profile-form account-profile-form" id="profileForm">
          <h2>Personal Information</h2>
          <div class="profile-fields">
            <label>First name<input name="first_name" maxlength="50" value="${esc(profile.first_name)}" required></label>
            <label>Last name<input name="last_name" maxlength="50" value="${esc(profile.last_name)}" required></label>
            <label>Username<input name="username" minlength="3" maxlength="20" pattern="[A-Za-z0-9_]{3,20}" value="${esc(profile.username)}" placeholder="e.g. kelvin_123" required><small>3-20 characters. Letters, numbers and underscores only.</small></label>
            <label>Email address<input name="email" type="email" value="${esc(profile.email)}" readonly><small>Email is your login address. Changing it requires a separate verification process.</small></label>
            <label>Phone number<input name="phone" type="tel" maxlength="25" value="${esc(profile.phone)}" placeholder="e.g. 012-3456789"></label>
            <label>Gender<select name="gender"><option value="">Prefer not to specify</option><option value="male" ${profile.gender === "male" ? "selected" : ""}>Male</option><option value="female" ${profile.gender === "female" ? "selected" : ""}>Female</option><option value="other" ${profile.gender === "other" ? "selected" : ""}>Other</option><option value="prefer_not_to_say" ${profile.gender === "prefer_not_to_say" ? "selected" : ""}>Prefer not to say</option></select></label>
            <label>Date of birth<input name="date_of_birth" type="date" max="${new Date().toISOString().slice(0,10)}" value="${esc(profile.date_of_birth)}"></label>
          </div>
          <div class="actions">
            <button type="submit">Save Changes</button>
            <button type="button" class="danger" onclick="deleteCustomerAccount()">Delete Account</button>
          </div>
        </form>
      </section>
    </div>`;

  $("profileForm").onsubmit = (e) => {
    e.preventDefault();
    act(async () => {
      const data = Object.fromEntries(new FormData(e.target));
      delete data.email;
      const result = await api("/customer/profile", "PUT", data);
      user.name = data.first_name;
      user.username = data.username;
      $("account").innerHTML = `<span>${esc(user.username || user.name)}</span> <button class="secondary" onclick="logout()">Sign out</button>`;
      showPopup("Profile Updated!", result.message);
    });
  };
}

async function customerAddresses() {
  const addresses = await api("/addresses");
  view.innerHTML = heading("My Account", "Manage your saved delivery addresses") +
    `<div class="account-layout"><aside class="account-menu panel"><h3>My Account</h3><a href="#profile">My Profile</a><a class="active" href="#address">Address</a></aside>
    <section class="account-content"><div class="panel"><h2>Saved Addresses</h2><p class="muted">Add multiple delivery addresses and choose one as your default address.</p>
    <div class="address-list">${addresses.length ? addresses.map(a => `<article class="saved-address"><div><strong>${esc(a.recipient_name)}</strong> · ${esc(a.recipient_phone)} ${a.is_default ? '<span class="tag">Default</span>' : ''}<p>${esc(a.address_line)}, ${esc(a.city)}, ${esc(a.state)} ${esc(a.postcode)}, ${esc(a.country)}</p></div><div class="address-actions"><div class="address-default-action">${a.is_default ? '<span class="default-current">Default address</span>' : `<button class="secondary" onclick="setDefaultAddress(${Number(a.address_id)})">Set as default</button>`}</div><div class="address-manage-actions"><button class="secondary" onclick="editAddress(${Number(a.address_id)})">Edit</button><button class="danger" onclick="deleteAddress(${Number(a.address_id)})">Delete</button></div></div></article>`).join('') : '<p>No saved addresses yet.</p>'}</div></div>
    <form class="panel address-edit-form" id="savedAddressForm"><h2 id="addressFormTitle">Add a New Address</h2><input type="hidden" name="address_id"><div class="profile-fields">
    <label>Recipient name<input name="recipient_name" maxlength="100" required></label><label>Phone number<input name="recipient_phone" type="tel" maxlength="30" required></label><label>Address<input name="address_line" maxlength="250" required></label><label>City<input name="city" maxlength="80" required></label><label>State<input name="state" maxlength="80" required></label><label>Postcode<input name="postcode" maxlength="20" required></label><label>Country<input name="country" value="Malaysia" maxlength="80" required></label></div><div class="actions"><button type="submit" id="saveAddressButton">Save Address</button><button type="button" class="secondary" id="cancelAddressEdit">Clear</button></div></form></section></div>`;
  const form = $("savedAddressForm");
  form.onsubmit = e => { e.preventDefault(); act(async () => { const data = Object.fromEntries(new FormData(form)); const id = data.address_id; delete data.address_id; const result = id ? await api(`/addresses/${id}`, "PUT", data) : await api("/addresses", "POST", data); showPopup(id ? "Address Updated" : "Address Saved", result.message); await customerAddresses(); }); };
  $("cancelAddressEdit").onclick = () => { form.reset(); form.elements.address_id.value = ""; $("addressFormTitle").textContent = "Add a New Address"; $("saveAddressButton").textContent = "Save Address"; };
}
async function editAddress(id) {
  await act(async () => { const a = (await api("/addresses")).find(x => Number(x.address_id) === id); if (!a) throw Error("Address not found"); await customerAddresses(); const f = $("savedAddressForm"); Object.entries(a).forEach(([k,v]) => { if (f.elements[k]) f.elements[k].value = v ?? ""; }); f.elements.address_id.value = id; $("addressFormTitle").textContent = "Edit Address"; $("saveAddressButton").textContent = "Update Address"; f.scrollIntoView({behavior:"smooth",block:"start"}); });
}
async function setDefaultAddress(id) { await act(async () => { const r = await api(`/addresses/${id}/default`, "PUT", {}); showPopup("Default Address Updated", r.message); await customerAddresses(); }); }
async function deleteAddress(id) { if (!confirm("Delete this saved address?")) return; await act(async () => { const r = await api(`/addresses/${id}`, "DELETE"); showPopup("Address Deleted", r.message); await customerAddresses(); }); }

async function deleteCustomerAccount() {
  if (!confirm("Delete your customer account? This action cannot be undone. Historical orders will be retained.")) return;
  await act(async () => {
    const result = await api("/customer/account", "DELETE");
    user = null;
    selectedCartIds = [];
    cartProducts = [];
    location.hash = "";
    await render();
    msg(result.message);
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
    `<div class="hero"><small>WELCOME TO FORME</small><h2>More considered. Less spent.</h2><a href="#shop">Shop the collection</a></div><h2>Available offers</h2><div class="grid">${p.map((x) => `<article class="panel"><h2>${x.percentage}% off</h2><p class="tag">${esc(x.promotion_code)}</p><p>Valid until ${esc(x.expiry_date)}</p>${x.minimum_spend_cents > 0 ? `<p>Minimum spend ${money(x.minimum_spend_cents / 100)}</p>` : ""}${x.per_customer_limit != null ? `<p>Redemption limit per customer: ${esc(x.per_customer_limit)}</p>` : ""}<button onclick="copyCode(${x.promotion_id})">Copy code</button></article>`).join("")}</div>`;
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
      if (quantity === 0 && $("cartItems") === list) msg("Item removed.");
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
  if (!selectedAddressId || !addresses.some(a => String(a.address_id) === String(selectedAddressId))) {
    const preferred = addresses.find(a => a.is_default);
    selectedAddressId = preferred ? String(preferred.address_id) : '';
  }
  if (location.hash !== '#checkout') return;
  view.innerHTML = '<p><a href="#cart">← Back to cart</a></p><h1>Checkout</h1>' +
    `<div class="split"><section class="panel"><h2>1. Shipping address</h2><label>Saved delivery address<select id="address"><option value="">Select a delivery address</option>${addresses.map(a => `<option value="${esc(a.address_id)}" ${String(a.address_id) === String(selectedAddressId) ? 'selected' : ''}>${esc(a.recipient_name + ' — ' + a.address_line + ', ' + a.city)}</option>`).join('')}</select></label>${addresses.length ? '' : '<p>No saved delivery address.</p>'}<details class="checkout-address-form"><summary>Add a delivery address</summary><form id="addressForm"><label>Recipient name<input name="recipient_name" maxlength="100" required></label><label>Phone number<input name="recipient_phone" type="tel" maxlength="30" required></label><label>Address<input name="address_line" maxlength="250" required></label><label>City<input name="city" maxlength="80" required></label><label>State<input name="state" maxlength="80" required></label><label>Postcode<input name="postcode" maxlength="20" required></label><label>Country<input name="country" value="Malaysia" maxlength="80" required></label><button type="submit" class="secondary">Save Delivery Address</button></form></details><h2>2. Payment method</h2><p>Simulated payment — no real charge or card details.</p><label><input style="width:auto" type="checkbox" id="confirm" disabled> Confirm simulated payment</label></section><section class="panel"><h2>Your order</h2><div id="checkoutItems"></div><label>Promotion code<input id="code" maxlength="30"></label><div class="actions"><button id="applyPromo" class="secondary">Apply</button><button id="removePromo" class="secondary">Remove</button></div><div id="quote"></div><button id="placeOrder" class="place-order-button" disabled>Place order</button></section></div>`;
  const code = $('code'), address = $('address'), confirm = $('confirm'),
    placeButton = $('placeOrder'), applyButton = $('applyPromo'), removeButton = $('removePromo'),
    quoteBox = $('quote'), itemBox = $('checkoutItems');
  $('addressForm').onsubmit = (event) => {
    event.preventDefault();
    act(async () => {
      const result = await api('/addresses', 'POST', Object.fromEntries(new FormData(event.target)));
      selectedAddressId = String(result.address.address_id);
      await checkout();
      showPopup('Address Saved!', result.message);
    });
  };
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
  address.onchange = () => { selectedAddressId = address.value; confirm.checked = false; sync(); };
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
async function orders(admin, orderId) {
  const page = location.hash;
  const data = await api("/orders");
  if (location.hash !== page) return;
  view.innerHTML =
    heading(
      admin ? "Order management" : "My orders",
      admin
        ? "Review and fulfil customer orders."
        : "Track deliveries and manage your orders.",
    ) +
    `<div class="split"><section class="panel"><h2>Order history</h2>${data.map((o) => `<div class="line"><div><strong>#FRM-${o.order_id}</strong><br>${esc(o.date)}<br>${money(o.total_amount)} <span class="tag">${esc(o.status)}</span></div><button class="secondary" onclick="detail(${o.order_id})">View</button></div>`).join("") || "No orders yet."}</section><section class="panel" id="detail">Select an order to view details.</section></div>`;
  if (data.length) await detail(orderId ?? data[0].order_id);
}
let orderDetailRequest = 0;
async function detail(id) {
  const panel = $("detail");
  if (!panel) return;
  const page = location.hash;
  const request = ++orderDetailRequest;
  const current = () => request === orderDetailRequest &&
    $("detail") === panel && location.hash === page;
  panel.textContent = "Loading order…";
  panel.setAttribute("aria-busy", "true");
  msg("");
  try {
    const o = await api("/orders/" + id),
      steps = ["Pending", "Processing", "Shipped", "Delivered"],
      next = steps[steps.indexOf(o.status) + 1];
    if (!current()) return;
    let recommendationSection = "";
    if (user.role === "customer" && o.status !== "Cancelled") {
      const purchasedIds = new Set(o.items.map((item) => Number(item.product_id)));
      const products = await api("/products");
      const recommendations = products.filter((product) =>
        !purchasedIds.has(Number(product.product_id)) && Number(product.quantity) > 0
      );
      recommendationSection = `<section class="recommendation-section"><h3>You may also like</h3><p class="muted">A few other essentials from the FORME collection.</p>${recommendations.length ? `<div class="recommendation-grid">${recommendations.map((product) => `<article class="recommendation-card">${picture(product)}<h4>${esc(product.product_name)}</h4><strong>${money(product.price)}</strong><button class="secondary" onclick="go('product/${Number(product.product_id)}')">View product</button></article>`).join("")}</div>` : '<p class="muted">There are no other available products to recommend right now.</p>'}</section>`;
    }
    if (!current()) return;
    panel.innerHTML =
      `<h2>Order #FRM-${o.order_id}</h2><p>${esc(o.date)} · ${esc(o.status)}</p>${o.status === "Cancelled" ? '<p class="tag">Cancelled — stock restored</p>' : `<div class="timeline">${steps.map((s, i) => `<span class="${i <= steps.indexOf(o.status) ? "done" : ""}">${s}</span>`).join("")}</div>`}<h3>Items in this order</h3>${o.items.map((i) => line(esc(i.product_name) + " × " + i.quantity, money(i.unit_price * i.quantity))).join("")}<h3>Shipping address</h3><p>${esc(o.shipping_address_snapshot)}</p>${o.promotion_code_snapshot ? line("Promotion", esc(o.promotion_code_snapshot) + " (" + Number(o.promotion_percentage_snapshot) + "%)") : ""}${line("Discount", money(o.discount_amount ?? 0))}${line("Total", money(o.total_amount))}<div class="actions">${user.role === "admin" && steps.includes(o.status) && next ? `<button onclick="updateOrder(${id},'${next}')">Mark ${next}</button>` : ""}${["Pending", "Processing"].includes(o.status) ? `<button class="danger" onclick="cancelOrder(${id})">Cancel order</button>` : ""}</div>${recommendationSection}`;
  } catch (error) {
    if (current()) {
      panel.textContent = "Unable to load this order. Select it to try again.";
      msg(error.message, true);
    }
  } finally {
    if (current()) panel.removeAttribute("aria-busy");
  }
}
async function updateOrder(id, status) {
    await act(async () => {
        const r = await api(
            '/orders/' + id,
            'PUT',
            { status }
        );
        await orders(true, id);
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
        await orders(user.role === 'admin', id);
        showPopup("Order Cancelled!", r.message);
    });
}
async function promotions() {
  promos = await api("/promotions");
  view.innerHTML =
    heading("Promotions", "Create offers and manage discount codes.") +
    `<div class="grid"><div class="metric">Active promotions<strong>${promos.filter((p) => p.valid).length}</strong></div><div class="metric">Total promotions<strong>${promos.length}</strong></div></div><section class="panel"><button onclick="editPromo()">+ New promotion</button>${table(
      ["Code", "Discount", "Starts", "Ends", "Minimum spend", "Customer limit", "Status", "Actions"],
      promos.map((p) => [
        esc(p.promotion_code),
        p.percentage + "%",
        esc(p.start_date || "Immediately"),
        esc(p.expiry_date),
        p.minimum_spend_cents > 0 ? money(p.minimum_spend_cents / 100) : "None",
        esc(p.per_customer_limit ?? "Unlimited"),
        esc(p.status),
        `<div class="actions"><button class="secondary" onclick="editPromo(${p.promotion_id})">Edit</button><button class="danger" onclick="deletePromo(${p.promotion_id})">Delete</button></div>`,
      ]),
    )}</section><section class="panel" id="promoform"></section>`;
  editPromo();
}
function editPromo(id) {
  const p = promos.find((x) => x.promotion_id === id);
  $("promoform").innerHTML =
    `<h2>${p ? "Edit promotion" : "Create promotion"}</h2><form id="pf"><div class="grid"><label>Discount code<input name="promotion_code" required maxlength="30" value="${esc(p?.promotion_code)}"></label><label>Percentage<input name="percentage" type="number" required min="0.01" max="100" step="0.01" value="${p?.percentage ?? ""}"></label><label>Start date (optional)<input name="start_date" type="date" value="${esc(p?.start_date)}"></label><label>Expiry date<input name="expiry_date" type="date" required value="${esc(p?.expiry_date)}"></label><label>Minimum spend in RM (optional)<input name="minimum_spend" type="number" min="0" step="0.01" value="${p?.minimum_spend_cents > 0 ? (p.minimum_spend_cents / 100).toFixed(2) : ""}"></label><label>Redemptions per customer (optional)<input name="per_customer_limit" type="number" min="1" step="1" value="${esc(p?.per_customer_limit)}"></label></div><button>Save promotion</button> <button type="button" class="secondary" onclick="editPromo()">Reset</button></form>`;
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
