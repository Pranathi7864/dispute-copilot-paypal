const express = require("express");
const rateLimit = require("express-rate-limit");
const cfg = require("./config");
const paypal = require("./paypal");
const { PRODUCTS, getProduct } = require("./catalog");
const { httpError, audit } = require("./security");

const router = express.Router();
const ORDER_ID = /^[A-Z0-9]{10,30}$/;
const PRODUCT_ID = /^[a-z0-9-]{1,40}$/;
const TTL_MS = 60 * 60 * 1000;
const pending = new Map(); // PayPal order id -> { product, state, result, createdAt }

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const getDb = () => require("./db"); // opened only when the store is actually used

function sweep() {
  const cutoff = Date.now() - TTL_MS;
  for (const [id, e] of pending) if (e.createdAt < cutoff) pending.delete(id);
}

router.use(rateLimit({ windowMs: 60_000, max: 20, standardHeaders: true, legacyHeaders: false }));
router.use((req, res, next) =>
  cfg.MOCK ? next(httpError("The store is only available with the PayPal sandbox", 503, true)) : next());

router.get("/config", (req, res) => res.json({ clientId: cfg.PAYPAL_CLIENT_ID, products: PRODUCTS }));

router.post("/orders", wrap(async (req, res) => {
  const pid = req.body?.product_id;
  const product = typeof pid === "string" && PRODUCT_ID.test(pid) ? getProduct(pid) : null;
  if (!product) throw httpError("Unknown product", 400);
  sweep();
  if (pending.size >= 500) throw httpError("Too many open orders, try again later", 429);
  const order = await paypal.createOrder(product);
  pending.set(order.id, { product, state: "CREATED", createdAt: Date.now() });
  audit("store_order_created", { product: product.id });
  res.json({ id: order.id });
}));

router.post("/orders/:orderId/capture", wrap(async (req, res) => {
  const { orderId } = req.params;
  if (!ORDER_ID.test(orderId)) throw httpError("Invalid request", 400);
  const entry = pending.get(orderId);
  if (!entry) throw httpError("Unknown order", 404);
  if (entry.state === "DONE") return res.json(entry.result); // repeated call: same answer
  if (entry.state === "CAPTURING") throw httpError("Capture already in progress", 409);

  entry.state = "CAPTURING";
  try {
    const data = await paypal.captureOrder(orderId);
    const cap = data.purchase_units?.[0]?.payments?.captures?.[0];
    if (data.status !== "COMPLETED" || cap?.status !== "COMPLETED") {
      throw httpError("Payment is not completed yet", 409);
    }
    if (cap.amount?.value !== entry.product.price || cap.amount?.currency_code !== entry.product.currency) {
      audit("store_amount_mismatch", { product: entry.product.id });
      entry.state = "FAILED";
      throw httpError("Payment amount did not match", 409);
    }

    // Save the order. A storage problem must never turn a successful payment into an error.
    const payer = data.payer || {};
    const buyerName = [payer.name?.given_name, payer.name?.surname].filter(Boolean).join(" ");
    let saved = { saved: false, reason: "SAVE_FAILED" };
    try {
      const store = getDb();
      saved = store.saveOrder(store.DEFAULT_SELLER, {
        paypal_transaction_id: cap.id,
        item: entry.product.name,
        amount_value: cap.amount.value,
        currency: cap.amount.currency_code,
        buyer_name: buyerName,
        buyer_email: payer.email_address,
      });
    } catch (e) {
      audit("store_save_failed", { message: String(e.message).slice(0, 100) });
    }

    const result = { status: "COMPLETED", transaction_id: cap.id, stored: saved.saved, reason: saved.reason };
    entry.state = "DONE";
    entry.result = result;
    audit("store_payment_captured", { stored: saved.saved, reason: saved.reason });
    res.json(result);
  } catch (e) {
    if (entry.state === "CAPTURING") entry.state = "CREATED"; // safe to retry: same idempotency key
    throw e;
  }
}));

module.exports = router;