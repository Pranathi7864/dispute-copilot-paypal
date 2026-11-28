// Test helper. Usage: node scripts/seed-order.js <TRANSACTION_ID> [DELIVERED|SHIPPED|NOT_SHIPPED]
// Turns consent ON and stores one sample order with sandbox-style data.
const store = require("../db");

const txn = process.argv[2];
const status = (process.argv[3] || "DELIVERED").toUpperCase();
if (!txn) { console.error("Usage: node scripts/seed-order.js <TRANSACTION_ID> [STATUS]"); process.exit(1); }

store.setConsent(store.DEFAULT_SELLER, true);
console.log(store.saveOrder(store.DEFAULT_SELLER, {
  paypal_transaction_id: txn, item: "gift", amount_value: "85.00", currency: "USD",
  buyer_name: "John Doe", buyer_email: "buyer@example.com",
}));
const shipped = status !== "NOT_SHIPPED";
console.log(store.updateShipping(store.DEFAULT_SELLER, txn, {
  delivery_status: status,
  carrier: shipped ? "FEDEX" : "",
  tracking_number: shipped ? "122533485" : "",
  shipped_on: shipped ? "2026-11-28" : "",
  delivered_on: status === "DELIVERED" ? "2026-11-28" : "",
  seller_notes: status === "DELIVERED" ? "Delivered and signed for at the order address." : "",
}));
console.log("Done. Consent is ON for", store.DEFAULT_SELLER);