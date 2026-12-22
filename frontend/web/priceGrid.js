'use strict';
// Shared by the static website and Expo. Zero rows are input shortcuts, never orders.
const HipoGrid = {
  levels(rows, ask, price, low, high, count = 5) {
    const grouped = new Map();
    for (const row of rows) {
      const p = Number(row.price),
        qty = Number(row.quantity ?? row.remaining);
      if (p > 0 && qty > 0) grouped.set(p, (grouped.get(p) || 0) + qty);
    }
    const sort = (a, b) => (ask ? a - b : b - a);
    const prices = [...grouped.keys()].sort(sort).slice(0, count);
    // Put empty ticks outside the real book, never ahead of a resting order.
    const step = ask ? 1 : -1;
    let next = (prices.at(-1) ?? Math.round(price)) + step;
    while (prices.length < count && next >= low && next <= high) {
      prices.push(next);
      next += step;
    }
    return prices.map((p) => ({ price: p, quantity: grouped.get(p) || 0 }));
  },
  axis(reference, bid, ask) {
    const base = Number(reference),
      extent = Math.max(2, base * 0.04, Math.abs((bid || base) - base), Math.abs((ask || base) - base));
    const step = Math.ceil(extent / 2);
    const min = Math.max(0, base - step * 2);
    return Array.from({ length: 5 }, (_, i) => min + (4 - i) * step);
  },
};
if (typeof module !== 'undefined') module.exports = HipoGrid;
