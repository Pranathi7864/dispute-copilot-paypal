const PRODUCTS = [
  { id: "bag-leather", name: "Handmade leather bag", price: "85.00", currency: "USD" },
  { id: "tote-canvas", name: "Canvas tote", price: "40.00", currency: "USD" },
  { id: "wallet-slim", name: "Slim leather wallet", price: "25.00", currency: "USD" },
];

const getProduct = (id) => PRODUCTS.find((p) => p.id === id) || null;

module.exports = { PRODUCTS, getProduct };