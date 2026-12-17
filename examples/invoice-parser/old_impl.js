"use strict";

/** Legacy oracle implementation of the invoice parser. */

function parseItems(rawInvoice) {
  const items = [];
  for (const row of rawInvoice.items || []) {
    const desc = String(row.desc || "").trim();
    if (!desc) continue;
    items.push({
      desc,
      qty: Number(row.qty),
      unit_cents: Number(row.unit_cents),
    });
  }
  return items;
}

function calculateTotals(items, taxBps) {
  const subtotal = items.reduce((acc, it) => acc + it.qty * it.unit_cents, 0);
  // Half-up rounding for non-negative minor units
  const tax = Math.floor((subtotal * taxBps + 5000) / 10000);
  return { subtotal, tax, total: subtotal + tax };
}

function renderSummary(invoiceId, totals) {
  return `INV:${invoiceId}|SUB:${totals.subtotal}|TAX:${totals.tax}|TOT:${totals.total}`;
}

function runCheckpoints(rawInvoice) {
  const items = parseItems(rawInvoice);
  const totals = calculateTotals(items, Number(rawInvoice.tax_bps || 0));
  const summary = renderSummary(String(rawInvoice.id), totals);
  return {
    steps: [
      { name: "parse", pieces: { items: JSON.stringify(items) } },
      { name: "calculate", pieces: { totals: JSON.stringify(totals) } },
      { name: "render", pieces: { summary } },
    ],
  };
}

module.exports = { parseItems, calculateTotals, renderSummary, runCheckpoints };
