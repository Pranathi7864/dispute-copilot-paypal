const Database = require("better-sqlite3");
const fs = require("fs");
const path = require("path");
const { clean } = require("./security");

const DB_FILE = process.env.DB_PATH || path.join(__dirname, "data", "copilot.db");
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

const db = new Database(DB_FILE);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  seller_id TEXT PRIMARY KEY,
  store_orders INTEGER NOT NULL DEFAULT 0 CHECK (store_orders IN (0, 1)),
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_id TEXT NOT NULL,
  paypal_transaction_id TEXT NOT NULL,
  item TEXT NOT NULL,
  amount_value TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  buyer_name TEXT,
  buyer_email TEXT,
  carrier TEXT,
  tracking_number TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'NOT_SHIPPED'
    CHECK (delivery_status IN ('NOT_SHIPPED', 'SHIPPED', 'DELIVERED')),
  shipped_on TEXT,
  delivered_on TEXT,
  seller_notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (seller_id, paypal_transaction_id)
);
CREATE INDEX IF NOT EXISTS idx_orders_seller ON orders (seller_id, created_at);
`);

const DEFAULT_SELLER = "seller-1"; // single seller for now; every query is already scoped by seller_id
const STATUSES = ["NOT_SHIPPED", "SHIPPED", "DELIVERED"];
const TXN = /^[A-Z0-9-]{6,40}$/;
const AMOUNT = /^\d{1,7}(\.\d{1,2})?$/;
const CURRENCY = /^[A-Z]{3}$/;
const CARRIER = /^[A-Z0-9_]{2,40}$/;
const TRACKING = /^[A-Za-z0-9]{6,40}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const now = () => new Date().toISOString();

// all queries are parameterized: no string-built SQL
const q = {
  getConsent: db.prepare("SELECT store_orders FROM settings WHERE seller_id = ?"),
  setConsent: db.prepare(`
    INSERT INTO settings (seller_id, store_orders, updated_at) VALUES (?, ?, ?)
    ON CONFLICT (seller_id) DO UPDATE SET store_orders = excluded.store_orders, updated_at = excluded.updated_at`),
  getOrder: db.prepare("SELECT * FROM orders WHERE seller_id = ? AND paypal_transaction_id = ?"),
  listOrders: db.prepare("SELECT * FROM orders WHERE seller_id = ? ORDER BY created_at DESC LIMIT 200"),
  insertOrder: db.prepare(`
    INSERT OR IGNORE INTO orders
      (seller_id, paypal_transaction_id, item, amount_value, currency, buyer_name, buyer_email, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  updateShipping: db.prepare(`
    UPDATE orders SET carrier = ?, tracking_number = ?, delivery_status = ?,
      shipped_on = ?, delivered_on = ?, seller_notes = ?, updated_at = ?
    WHERE seller_id = ? AND paypal_transaction_id = ?`),
  deleteOrders: db.prepare("DELETE FROM orders WHERE seller_id = ?"),
};

const bad = (msg) => Object.assign(new Error(msg), { status: 400, expose: true });

function getConsent(sellerId) {
  return q.getConsent.get(sellerId)?.store_orders === 1;
}
function setConsent(sellerId, on) {
  q.setConsent.run(sellerId, on ? 1 : 0, now());
}

function saveOrder(sellerId, o) {
  if (!getConsent(sellerId)) return { saved: false, reason: "CONSENT_OFF" };
  const txn = String(o.paypal_transaction_id || "");
  const amount = String(o.amount_value || "");
  const currency = String(o.currency || "USD");
  const item = clean(o.item, 120);
  if (!TXN.test(txn)) throw bad("Invalid transaction id");
  if (!AMOUNT.test(amount)) throw bad("Invalid amount");
  if (!CURRENCY.test(currency)) throw bad("Invalid currency");
  if (!item) throw bad("Item required");
  const t = now();
  const r = q.insertOrder.run(sellerId, txn, item, amount, currency,
    clean(o.buyer_name, 100) || null, clean(o.buyer_email, 120) || null, t, t);
  return { saved: r.changes === 1, reason: r.changes === 1 ? "OK" : "ALREADY_EXISTS" };
}

function updateShipping(sellerId, txn, s) {
  if (!TXN.test(String(txn))) throw bad("Invalid transaction id");
  const status = String(s.delivery_status || "");
  if (!STATUSES.includes(status)) throw bad("Invalid delivery status");
  let carrier = null, tracking = null;
  if (status !== "NOT_SHIPPED") {
    carrier = String(s.carrier || "").toUpperCase();
    tracking = String(s.tracking_number || "");
    if (!CARRIER.test(carrier)) throw bad("Invalid carrier");
    if (!TRACKING.test(tracking)) throw bad("Invalid tracking number");
  }
  const shipped = s.shipped_on ? String(s.shipped_on) : null;
  const delivered = s.delivered_on ? String(s.delivered_on) : null;
  if ((shipped && !DATE.test(shipped)) || (delivered && !DATE.test(delivered))) throw bad("Invalid date");
  const r = q.updateShipping.run(carrier, tracking, status, shipped, delivered,
    clean(s.seller_notes, 300) || null, now(), sellerId, txn);
  return { updated: r.changes === 1 };
}

const getOrder = (sellerId, txn) => q.getOrder.get(sellerId, String(txn));
const listOrders = (sellerId) => q.listOrders.all(sellerId);
const deleteAllData = (sellerId) => q.deleteOrders.run(sellerId).changes;

module.exports = {
  DEFAULT_SELLER, getConsent, setConsent, saveOrder, updateShipping, getOrder, listOrders, deleteAllData,
};