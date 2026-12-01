(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  let products = [];
  let selected = null;

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const setMsg = (text, kind) => { $("result").textContent = text || ""; $("result").className = "msg " + (kind || ""); };

  async function post(url, body) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  function renderProducts() {
    const box = $("products");
    box.replaceChildren();
    for (const p of products) {
      const b = el("button", "product" + (p.id === selected ? " active" : ""));
      b.append(el("span", "", p.name), el("strong", "", `${p.price} ${p.currency}`));
      b.addEventListener("click", () => { selected = p.id; setMsg(""); renderProducts(); });
      box.append(b);
    }
  }

  function loadPayPal(clientId) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(clientId)}&currency=USD&intent=capture`;
      s.onload = resolve;
      s.onerror = () => reject(new Error("Could not load PayPal"));
      document.head.append(s);
    });
  }

  (async function init() {
    try {
      const cfg = await (await fetch("/api/store/config")).json();
      if (!cfg.clientId) throw new Error("Store unavailable");
      products = cfg.products;
      selected = products[0]?.id || null;
      renderProducts();
      await loadPayPal(cfg.clientId);
      window.paypal.Buttons({
        createOrder: async () => (await post("/api/store/orders", { product_id: selected })).id,
        onApprove: async (data) => {
          setMsg("Confirming your payment...");
          const r = await post(`/api/store/orders/${encodeURIComponent(data.orderID)}/capture`);
          setMsg(
            `Payment complete. Transaction ID: ${r.transaction_id}. ` +
            (r.stored ? "The seller saved this order record." : "The seller has not enabled order records."),
            "ok"
          );
        },
        onError: () => setMsg("Payment could not be completed. You were not charged twice, so please try again.", "error"),
      }).render("#paypal-button");
    } catch (e) {
      setMsg(e.message, "error");
    }
  })();
})();
