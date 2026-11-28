const fs = require("fs");
const path = require("path");
const cfg = require("./config");

// Mock mode: the original demo file (keeps the hosted demo behaviour unchanged)
function fromJson(txnId) {
  let orders = {};
  try { orders = JSON.parse(fs.readFileSync(path.join(__dirname, "data", "orders.json"), "utf8")); }
  catch { return null; }
  return Object.hasOwn(orders, txnId) ? orders[txnId] : null;
}

// Real mode: the seller's own order records in the database, only if the seller opted in
function fromDb(txnId) {
  const store = require("./db"); // loaded only in real mode
  if (!store.getConsent(store.DEFAULT_SELLER)) return null;
  const row = store.getOrder(store.DEFAULT_SELLER, txnId);
  if (!row) return null;
  return {
    item: row.item,
    shipped_on: row.shipped_on,
    carrier: row.carrier,
    tracking_number: row.tracking_number,
    delivery_status: row.delivery_status,
    delivered_on: row.delivered_on,
    seller_notes: row.seller_notes || "",
  };
}

function getRecord(txnId) {
  if (typeof txnId !== "string" || !txnId) return null;
  return cfg.MOCK ? fromJson(txnId) : fromDb(txnId);
}

module.exports = { getRecord };