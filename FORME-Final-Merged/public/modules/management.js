/* Shared UI for the Product and Inventory pages. The host supplies api, esc, money, view and msg. */
window.FormeManagement = (() => {
  const statuses = { in: "In stock", low: "Low stock", out: "Out of stock" };

  function badge(row) {
    const status = Object.hasOwn(statuses, row.stock_status) ? row.stock_status : "out";
    return `<span class="stock-badge stock-${status}">${statuses[status]}</span>`;
  }

  function metrics(entries) {
    return `<div class="grid management-metrics">${entries.map(([label, count]) =>
      `<div class="metric">${esc(label)}<strong>${Number(count).toLocaleString("en-MY")}</strong></div>`
    ).join("")}</div>`;
  }

  function openDialog(title, content, submitLabel, onSubmit) {
    if (view.querySelector(".management-dialog")) return;
    const dialog = document.createElement("dialog");
    dialog.className = "management-dialog";
    dialog.setAttribute("aria-labelledby", "managementDialogTitle");
    dialog.innerHTML = `<form><h2 id="managementDialogTitle">${esc(title)}</h2>
      ${content}<p class="form-error" role="alert"></p>
      <div class="actions"><button type="button" class="secondary" data-close>
      ${submitLabel ? "Cancel" : "Close"}</button>${submitLabel ? `<button type="submit">${esc(submitLabel)}</button>` : ""}</div>
      </form>`;
    view.append(dialog);
    const form = dialog.querySelector("form");
    const cancel = dialog.querySelector("[data-close]");
    const error = dialog.querySelector("[role=alert]");
    cancel.onclick = () => dialog.close();
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.oncancel = event => { if (cancel.disabled) event.preventDefault(); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (!onSubmit || cancel.disabled) return;
      const submit = form.querySelector("[type=submit]");
      cancel.disabled = submit.disabled = true;
      error.textContent = "";
      try {
        if (await onSubmit(form) !== false && dialog.open) dialog.close();
      } catch (e) {
        error.textContent = e.message;
      } finally {
        cancel.disabled = submit.disabled = false;
      }
    };
    dialog.showModal();
    return form;
  }

  async function action(button, fn) {
    if (button.disabled) return;
    button.disabled = true;
    try {
      await fn();
    } catch (e) {
      if (button.isConnected) msg(e.message, true);
    } finally {
      button.disabled = false;
    }
  }

  return { badge, metrics, openDialog, action };
})();
