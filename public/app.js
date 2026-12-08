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
  if (!r.ok) throw Error(d.error);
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
  location.hash = p;
  if (location.hash === "#" + p) render();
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
async function render() {
  await act(async () => {
    user = await api("/me");
    $("account").innerHTML = user
      ? `${esc(user.name)} <button class="secondary" onclick="logout()">Sign out</button>`
      : "";
    $("nav").innerHTML =
      user && user.role === "customer"
        ? '<a href="#shop">Shop</a><a href="#offers">Offers</a><a href="#history">My orders</a><a href="#cart">Shopping Cart</a><div class="nav-dropdown"><a href="#profile" class="nav-account">My Account</a><div class="nav-submenu"><a href="#profile">My Profile</a></div></div>'
        : "";
    $("side").hidden = user?.role !== "admin";
    $("side").innerHTML =
      '<small>MANAGEMENT</small><a href="#analytics">Orders & analytics</a><a href="#orders">Order management</a><a href="#promotions">Promotions</a>';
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
            cart: shoppingCart,
            checkout,
            history: () => orders(false),
            profile: customerProfile,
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
  const avatar = profile.avatar_url
    ? `<img src="${esc(profile.avatar_url)}" alt="Profile photo" class="avatar-preview" id="avatarPreview">`
    : `<div class="avatar-placeholder" id="avatarPreview">${esc((profile.first_name || "C").charAt(0).toUpperCase())}</div>`;
  view.innerHTML =
    heading("My Account", "Manage your personal information and account details") +
    `<div class="account-layout">
      <aside class="account-menu panel">
        <h3>My Account</h3>
        <a class="active" href="#profile">My Profile</a>
      </aside>
      <section class="account-content">
        <div class="panel avatar-panel">
          <div class="avatar-wrap">${avatar}</div>
          <div class="avatar-details">
            <h2>Profile Photo</h2>
            <p class="muted">Upload a JPG, PNG or WebP image (maximum 2 MB).</p>
            <label class="file-label">Choose Photo<input id="avatarFile" type="file" accept="image/jpeg,image/png,image/webp"></label>
            <button type="button" class="secondary" id="uploadAvatar">Upload Photo</button>
          </div>
        </div>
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

  $("uploadAvatar").onclick = () => act(async () => {
    const file = $("avatarFile").files[0];
    if (!file) throw Error("Please choose a profile photo first");
    if (file.size > 2 * 1024 * 1024) throw Error("Avatar image must be 2 MB or smaller");
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
      throw Error("Please select a JPG, PNG or WebP image");
    const image = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error("Could not read the selected image"));
      reader.readAsDataURL(file);
    });
    const result = await api("/customer/avatar", "POST", { image });
    $("avatarPreview").outerHTML = `<img src="${esc(result.avatar_url)}" alt="Profile photo" class="avatar-preview" id="avatarPreview">`;
    $("avatarFile").value = "";
    showPopup("Photo Updated!", result.message);
  });

  $("profileForm").onsubmit = (e) => {
    e.preventDefault();
    act(async () => {
      const data = Object.fromEntries(new FormData(e.target));
      delete data.email;
      const result = await api("/customer/profile", "PUT", data);
      user.name = data.first_name;
      $("account").innerHTML = `${esc(user.name)} <button class="secondary" onclick="logout()">Sign out</button>`;
      showPopup("Profile Updated!", result.message);
    });
  };
}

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
    selectedCartIds = [];
    cartProducts = [];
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
  const products = await api("/products");

  view.innerHTML =
    heading("Everyday essentials", "Shop the FORME collection") +
    `
        <div class="grid">
            ${products
              .map(
                (p) => `
                <div class="card product-card">

                    <img
                        class="product-image"
                        src="/images/product-${p.product_id}.png"
                        alt="${esc(p.product_name)}"
                        onclick="productDetails(${p.product_id})"
                    >

                    <h2>${esc(p.product_name)}</h2>

                    <strong>${money(p.price)}</strong>

                    <p class="${p.quantity > 0 ? "in-stock" : "out-of-stock"}">

                        ${
                          p.quantity > 0
                            ? p.quantity + " in stock"
                            : "Out of stock"
                        }

                    </p>

                    <div class="product-actions">

                        <button
                            class="detail-button"
                            onclick="productDetails(${p.product_id})">
                            View Details
                        </button>

                        <button
                            onclick="quickOrder(${p.product_id})"
                            ${p.quantity > 0 ? "" : "disabled"}>

                            ${p.quantity > 0 ? "Order Now" : "Unavailable"}

                        </button>

                    </div>

                </div>
            `,
              )
              .join("")}
        </div>
    `;
}

async function quickOrder(id) {
    await act(async () => {
        const [products, items] = await Promise.all([
            api("/products"),
            api("/cart")
        ]);

        const p = products.find(
            i => Number(i.product_id) === id
        );

        if (!p || p.quantity <= 0) {
            await shop();

            showPopup(
                "Out of Stock!",
                "This product is unavailable.",
                "error"
            );

            return;
        }

        const existing = Number(
            items.find(
                i => Number(i.product_id) === id
            )?.quantity || 0
        );

        const quantity = Math.max(existing, 1);

        if (quantity > p.quantity) {
            showPopup(
                "Insufficient Stock!",
                "Please adjust your cart quantity.",
                "error"
            );

            return;
        }

        await api("/cart/" + id, "PUT", {
            quantity: quantity
        });

        selectedCartIds = [id];

        go("checkout");
    });
}



async function productDetails(id) {
  const [products, items] = await Promise.all([api("/products"), api("/cart")]);

  const x = products.find((p) => Number(p.product_id) === id);

  if (!x) {
    view.innerHTML = `
            <p>Product not found.</p>
            <a href="#shop">Back to shop</a>
        `;
    return;
  }

  const existing = Number(
    items.find((i) => Number(i.product_id) === id)?.quantity || 0,
  );

  const available = Math.max(0, Number(x.quantity));

  const initialQty = available ? Math.min(existing || 1, available) : 0;

  view.innerHTML = `
        <p>
            <a href="#shop">← Back to shop</a>
        </p>

        <section class="panel product-detail">

            ${picture(x)}

            <div>
                <small>FORME COLLECTION · SKU ${id}</small>

                <h1>${esc(x.product_name)}</h1>

                <p class="product-price">
                    ${money(x.price)}
                </p>

                <p>${esc(x.description)}</p>

                <p class="${available > 0 ? "in-stock" : "out-of-stock"}">

                    ${available > 0 ? available + " in stock" : "Out of stock"}
                </p>

                <p>${existing} in your cart</p>

                <form id="productForm">

                    <label>
                        Order quantity

                        <input
                            id="productQty"
                            type="number"
                            min="1"
                            max="${available}"
                            value="${initialQty}"
                            required
                            ${available ? "" : "disabled"}
                        >
                    </label>

                    <p>
                        Subtotal:
                        <strong id="productSubtotal">
                            ${money(initialQty * x.price)}
                        </strong>
                    </p>

                    <button ${available ? "" : "disabled"}>
                        ${available ? "Update Cart" : "Out of Stock"}
                    </button>
                    <a href="#cart">View Shopping Cart</a>



                </form>
            </div>
        </section>
    `;

  const q = $("productQty");

  q.oninput = () => {
    $("productSubtotal").textContent = money(Number(q.value) * Number(x.price));
  };

  $("productForm").onsubmit = (e) => {
    e.preventDefault();

    act(async () => {
      const n = Number(q.value);

      if (!Number.isInteger(n) || n < 1 || n > available) {
        throw Error("Invalid quantity");
      }

      const r = await api("/cart/" + id, "PUT", { quantity: n });

      await productDetails(id);

      showPopup("Cart Updated!", r.message);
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

async function shoppingCart() {
  cartProducts = await api("/cart");
  selectedCartIds = selectedCartIds.filter((id) =>
    cartProducts.some((i) => Number(i.product_id) === id),
  );
  view.innerHTML =
    heading("Shopping Cart", "Select the products you wish to purchase") +
    `
        <div class="cart-layout">

            <section class="panel">

                <div class="cart-header">
                    <label>
                        <input
                            type="checkbox"
                            id="selectAll"
                            onchange="toggleAllCart(this.checked)"
                        >
                        Select All
                    </label>
                </div>

                ${
                  cartProducts
                    .map(
                      (i) => `
                    <div class="cart-item">

                        <input
                            type="checkbox"
                            class="cart-checkbox"
                            value="${i.product_id}"
                            ${
                              selectedCartIds.includes(Number(i.product_id))
                                ? "checked"
                                : ""
                            }
                            onchange="calculateSubtotal()"
                        >

                        ${picture(i)}

                        <div class="cart-info">

                            <h3>${esc(i.product_name)}</h3>

                            <p>${money(i.price)} / unit</p>

                            <p class="${
                              i.stock > 0 ? "in-stock" : "out-of-stock"
                            }">

                                ${
                                  i.stock > 0
                                    ? i.stock + " in stock"
                                    : "Out of stock"
                                }

                            </p>

                            <div class="cart-quantity">

                                <button
                                    onclick="changeCartQuantity(
                                        ${i.product_id}, -1
                                    )"
                                    ${i.quantity <= 1 ? "disabled" : ""}>
                                    -
                                </button>

                                <input
                                    type="number"
                                    min="1"
                                    max="${i.stock}"
                                    value="${i.quantity}"
                                    onchange="updateCartQuantity(
                                        ${i.product_id},
                                        this.value
                                    )"
                                    ${i.stock <= 0 ? "disabled" : ""}
                                >

                                <button
                                    onclick="changeCartQuantity(
                                        ${i.product_id}, 1
                                    )"
                                    ${i.quantity >= i.stock ? "disabled" : ""}>
                                    +
                                </button>

                            </div>

                        </div>

                        <div class="cart-price">

                            <strong>
                                ${money(i.price * i.quantity)}
                            </strong>

                            <button
                                class="danger"
                                onclick="removeCartItem(
                                    ${i.product_id}
                                )">
                                Remove
                            </button>

                        </div>

                    </div>

                `,
                    )
                    .join("") ||
                  `
                    <p>Your shopping cart is empty.</p>
                    <a href="#shop">Continue Shopping</a>
                `
                }

            </section>

            <section class="panel cart-summary">

                <h2>Order Summary</h2>

                <div class="line">
                    <span>Selected Products</span>
                    <strong id="selectedCount">0</strong>
                </div>

                <div class="line">
                    <span>Total Quantity</span>
                    <strong id="selectedQuantity">0</strong>
                </div>

                <div class="line">
                    <span>Subtotal</span>
                    <strong id="cartSubtotal">
                        RM 0.00
                    </strong>
                </div>

                <button
                    id="checkoutButton"
                    onclick="proceedToCheckout()"
                    disabled>
                    Proceed to Checkout
                </button>

                <a href="#shop">Continue Shopping</a>

            </section>

        </div>
    `;

  calculateSubtotal();
}

function calculateSubtotal() {
  const boxes = [...document.querySelectorAll(".cart-checkbox")];

  selectedCartIds = boxes
    .filter((box) => box.checked)
    .map((box) => Number(box.value));

  const selectedProducts = cartProducts.filter((i) =>
    selectedCartIds.includes(Number(i.product_id)),
  );

  const subtotal = selectedProducts.reduce(
    (sum, i) => sum + i.price * i.quantity,
    0,
  );

  const quantity = selectedProducts.reduce((sum, i) => sum + i.quantity, 0);

  $("selectedCount").textContent = selectedProducts.length;

  $("selectedQuantity").textContent = quantity;

  $("cartSubtotal").textContent = money(subtotal);

  const invalidStock = selectedProducts.some(
    (i) => i.quantity > i.stock || i.quantity <= 0,
  );

  $("checkoutButton").disabled = selectedProducts.length === 0 || invalidStock;

  $("selectAll").checked =
    boxes.length > 0 && boxes.every((box) => box.checked);

  $("selectAll").indeterminate =
    selectedProducts.length > 0 && selectedProducts.length < boxes.length;
}

function toggleAllCart(checked) {
  document.querySelectorAll(".cart-checkbox").forEach((box) => {
    box.checked = checked;
  });

  calculateSubtotal();
}
async function updateCartQuantity(id, quantity) {
  await act(async () => {
    const item = cartProducts.find((i) => Number(i.product_id) === id);

    const q = Number(quantity);

    if (!item || !Number.isSafeInteger(q) || q < 1 || q > item.stock) {
      await shoppingCart();

      showPopup(
        "Invalid Quantity!",
        "Please enter a quantity within available stock.",
        "error",
      );

      return;
    }

    await api("/cart/" + id, "PUT", {
      quantity: q,
    });

    await shoppingCart();
  });
}

async function changeCartQuantity(id, amount) {
  const item = cartProducts.find((i) => Number(i.product_id) === id);

  if (!item) return;

  await updateCartQuantity(id, Number(item.quantity) + amount);
}

async function removeCartItem(id) {
  if (!confirm("Remove this product from your cart?")) {
    return;
  }

  await act(async () => {
    await api("/cart/" + id, "PUT", {
      quantity: 0,
    });

    selectedCartIds = selectedCartIds.filter((productId) => productId !== id);

    await shoppingCart();

    showPopup(
      "Product Removed!",
      "The product has been removed from your cart.",
    );
  });
}

function proceedToCheckout() {
  if (selectedCartIds.length === 0) {
    showPopup(
      "No Products Selected!",
      "Please select at least one product.",
      "error",
    );

    return;
  }

  go("checkout");
}

async function checkout() {
  const [allItems, addresses] = await Promise.all([
    api("/cart"),
    api("/addresses"),
  ]);

  const items = allItems.filter((i) =>
    selectedCartIds.includes(Number(i.product_id)),
  );

  if (selectedCartIds.length === 0 || items.length !== selectedCartIds.length) {
    go("cart");
    return;
  }

  if (items.some((i) => i.quantity > i.stock || i.quantity <= 0)) {
    go("cart");

    showPopup(
      "Insufficient Stock!",
      "Please adjust your cart quantities.",
      "error",
    );

    return;
  }
  view.innerHTML =
    heading("Checkout", "Cart / Shipping & payment / Confirmation") +
    `<div class="split"><section class="panel"><h2>1. Shipping address</h2><label>Saved delivery address<select id="address"><option value="">Select a delivery address</option>${addresses.map((a) => `<option value="${a.address_id}" ${String(a.address_id) === String(selectedAddressId) ? "selected" : ""}>${esc(a.recipient_name + " — " + a.address_line + ", " + a.city)}</option>`).join("")}</select></label><form id="addressForm"><h3>Add a delivery address</h3><label>Recipient name<input name="recipient_name" maxlength="100" required></label><label>Phone number<input name="recipient_phone" type="tel" maxlength="30" required></label><label>Address<input name="address_line" maxlength="250" required></label><label>City<input name="city" maxlength="80" required></label><label>State<input name="state" maxlength="80" required></label><label>Postcode<input name="postcode" maxlength="20" required></label><label>Country<input name="country" value="Malaysia" maxlength="80" required></label><button type="submit" class="secondary">Save Delivery Address</button></form><h2>2. Payment method</h2><p>Simulated payment — no real charge or card details.</p><label><input style="width:auto" type="checkbox" id="confirm"> Confirm simulated payment</label></section><section class="panel"><h2>Your order</h2>${items.map((i) => line(esc(i.product_name) + " × " + i.quantity, money(i.price * i.quantity))).join("") || "<p>Your cart is empty.</p>"}<label>Promotion code<input id="code"></label><button class="secondary" onclick="applyCode()">Apply</button><div id="quote">${line("Subtotal", money(items.reduce((s, i) => s + i.price * i.quantity, 0)))}</div><button onclick="place()">Place order</button></section></div>`;

  $("addressForm").onsubmit = (e) => {
    e.preventDefault();
    act(async () => {
      const data = Object.fromEntries(new FormData(e.target));
      const result = await api("/addresses", "POST", data);
      selectedAddressId = String(result.address.address_id);
      await checkout();
      showPopup("Address Saved!", result.message);
    });
  };
}
async function applyCode() {
    await act(async () => {
        const q = await api("/quote", "POST", {
            code: $("code").value,
            selected_items: selectedCartIds
        });

        $("quote").innerHTML =
            line("Subtotal", money(q.subtotal)) +
            line("Discount", money(q.discount)) +
            line("Total", money(q.total));

        msg("Order total calculated");
    });
}
async function place() {
    await act(async () => {
        if (!$("address") || !$("address").value)
            throw Error("Please add or select a delivery address first");
        const r = await api("/orders", "POST", {
            code: $("code").value,
            address_id: Number($("address").value),
            confirm: $("confirm").checked,
            selected_items: selectedCartIds
        });

        selectedCartIds = [];

        location.hash = "history";

        await orders(false);

        showPopup(
            "Order Successful!",
            r.message
        );
    });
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
      `<h2>Order #FRM-${o.order_id}</h2><p>${esc(o.date)} · ${esc(o.status)}</p><div class="timeline">${steps.map((s, i) => `<span class="${i <= steps.indexOf(o.status) ? "done" : ""}">${s}</span>`).join("")}</div><h3>Items in this order</h3>${o.items.map((i) => line(esc(i.product_name) + " × " + i.quantity, money(i.unit_price * i.quantity))).join("")}<h3>Shipping address</h3><p>${esc(o.shipping_address_snapshot)}</p>${line("Discount", money(o.discount_amount))}${line("Total", money(o.total_amount))}<div class="actions">${user.role === "admin" && steps.includes(o.status) && next ? `<button onclick="updateOrder(${id},'${next}')">Mark ${next}</button>` : ""}${["Pending", "Processing"].includes(o.status) ? `<button class="danger" onclick="cancelOrder(${id})">Cancel order</button>` : ""}</div>`;
  });
}
async function updateOrder(id, status) {
  await act(async () => {
    const r = await api("/orders/" + id, "PUT", { status });
    await orders(true);
    await detail(id);
    showPopup("Order Updated!", r.message);
  });
}
async function cancelOrder(id) {
  if (!confirm("Cancel this order and restore stock?")) return;
  await act(async () => {
    const r = await api("/orders/" + id, "DELETE");
    await orders(user.role === "admin");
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
      showPopup(p ? "Promotion Updated!" : "Promotion Created!", r.message);
    });
  };
}
async function deletePromo(id) {
  if (!confirm("Delete or deactivate this promotion?")) return;
  await act(async () => {
    const r = await api("/promotions/" + id, "DELETE");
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
