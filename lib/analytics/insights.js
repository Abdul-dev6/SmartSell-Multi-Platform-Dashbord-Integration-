import Order from "@/models/Order";
import Product from "@/models/Product";
import Inventory from "@/models/Inventory";
import AmazonOrder from "@/models/AmazonOrder";
import AmazonAccount from "@/models/AmazonAccount";
import SyncError from "@/models/SyncError";
import { roiOf } from "@/lib/analytics/dashboard";
import { LOW_STOCK_THRESHOLD } from "@/components/dashboard/shared/catalogFilters";

// Reports beyond the dashboard: weekly sales, customer insights, product
// performance and a business health score. Shopify and Amazon (production
// accounts only). Every query is scoped to the user. Amounts are only added
// together within one currency (the store's main one).

const DAY = 86400000;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const round2 = (n) => Math.round(n * 100) / 100;
const clamp = (n, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, n));

function validTimezone(tz) {
  if (!tz) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

// What counts as a sale: same rules as the dashboard.
function shopifyScope(userId, stores) {
  return { user: userId, shopifyStore: { $in: stores.map((s) => s._id) }, deletedAt: null, cancelledAt: null, financialStatus: { $ne: "voided" } };
}
const amazonScope = (userId) => ({ user: userId, environment: "production", status: { $ne: "CANCELLED" } });
const shopifyRevenue = { $ifNull: ["$currentTotalPrice", "$totalPrice"] };

// The currency most Shopify orders use (or the store's).
async function mainCurrency(userId, stores) {
  const [top] = await Order.aggregate([{ $match: shopifyScope(userId, stores) }, { $group: { _id: "$currency", n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 1 }]);
  if (top?._id) return top._id;
  if (stores[0]?.currency) return stores[0].currency;
  const [amazon] = await AmazonOrder.aggregate([{ $match: amazonScope(userId) }, { $group: { _id: "$total.currency", n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 1 }]);
  return amazon?._id || null;
}

// The local dates ("YYYY-MM-DD") of the last `count` Mondays in `timezone`,
// oldest first, the last one being this week's.
export function mondaysBefore(now, timezone, count) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "numeric", day: "numeric", weekday: "short" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const offset = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[parts.weekday];
  const monday = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) - offset * DAY;
  return Array.from({ length: count }, (_, i) => new Date(monday - (count - 1 - i) * 7 * DAY).toISOString().slice(0, 10));
}

// ── Weekly sales ─────────────────────────────────────────────────────────
// The last `weeks` weeks (Monday to Sunday, store time zone), per marketplace.
export async function getWeeklySales(userId, stores, { weeks = 12, now = new Date() } = {}) {
  const timezone = validTimezone(stores[0]?.timezone);
  const currency = await mainCurrency(userId, stores);
  // Each order's week, as the local date of its Monday ("YYYY-MM-DD").
  const weekOf = (field) => ({
    $dateToString: { format: "%Y-%m-%d", timezone, date: { $dateTrunc: { date: field, unit: "week", startOfWeek: "monday", timezone } } },
  });
  const since = new Date(now.getTime() - (weeks * 7 + 7) * DAY);

  const [shopify, amazon] = await Promise.all([
    Order.aggregate([
      { $match: { ...shopifyScope(userId, stores), currency, shopifyCreatedAt: { $gte: since } } },
      { $group: { _id: weekOf("$shopifyCreatedAt"), revenue: { $sum: shopifyRevenue }, orders: { $sum: 1 } } },
    ]),
    AmazonOrder.aggregate([
      { $match: { ...amazonScope(userId), "total.currency": currency, createdTime: { $gte: since } } },
      { $group: { _id: weekOf("$createdTime"), revenue: { $sum: { $ifNull: ["$total.amount", 0] } }, orders: { $sum: 1 } } },
    ]),
  ]);

  // Week starts (local Mondays), oldest first, ending with the current week.
  const starts = mondaysBefore(now, timezone, weeks);
  const byWeek = (rows) => new Map(rows.map((r) => [r._id, r]));
  const s = byWeek(shopify);
  const a = byWeek(amazon);
  const label = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

  const series = starts.map((start) => {
    const sr = s.get(start);
    const ar = a.get(start);
    const shopifyRev = round2(sr?.revenue || 0);
    const amazonRev = round2(ar?.revenue || 0);
    return {
      weekStart: start,
      label: label(start),
      shopify: shopifyRev,
      amazon: amazonRev,
      revenue: round2(shopifyRev + amazonRev),
      orders: (sr?.orders || 0) + (ar?.orders || 0),
    };
  });
  const last = series[series.length - 1];
  const prev = series[series.length - 2];
  return {
    currency,
    timezone,
    weeks: series,
    thisWeek: last,
    change: prev?.revenue ? round2(((last.revenue - prev.revenue) / prev.revenue) * 100) : null,
  };
}

// ── Customer insights (Shopify only: Amazon orders carry no buyer data) ──
export async function getCustomerInsights(userId, stores, { now = new Date(), topLimit = 5 } = {}) {
  const timezone = validTimezone(stores[0]?.timezone);
  const currency = await mainCurrency(userId, stores);
  const match = { ...shopifyScope(userId, stores), currency };
  const customerKey = { $toLower: { $ifNull: ["$customer.email", { $ifNull: ["$customer.name", ""] }] } };

  const [customers, weekdays, guests] = await Promise.all([
    Order.aggregate([
      { $match: { ...match, $or: [{ "customer.email": { $nin: [null, ""] } }, { "customer.name": { $nin: [null, ""] } }] } },
      {
        $group: {
          _id: customerKey,
          name: { $first: "$customer.name" },
          orders: { $sum: 1 },
          spend: { $sum: shopifyRevenue },
          firstOrderAt: { $min: "$shopifyCreatedAt" },
          lastOrderAt: { $max: "$shopifyCreatedAt" },
        },
      },
    ]),
    Order.aggregate([
      { $match: match },
      { $group: { _id: { $isoDayOfWeek: { date: "$shopifyCreatedAt", timezone } }, orders: { $sum: 1 }, revenue: { $sum: shopifyRevenue } } },
    ]),
    Order.countDocuments({ ...match, "customer.email": { $in: [null, ""] }, "customer.name": { $in: [null, ""] } }),
  ]);

  const since30 = new Date(now.getTime() - 30 * DAY);
  const total = customers.length;
  const returning = customers.filter((c) => c.orders >= 2).length;
  const totalSpend = customers.reduce((n, c) => n + c.spend, 0);
  const totalOrders = customers.reduce((n, c) => n + c.orders, 0);
  const newLast30 = customers.filter((c) => c.firstOrderAt >= since30).length;
  const returningLast30 = customers.filter((c) => c.firstOrderAt < since30 && c.lastOrderAt >= since30).length;
  const dayMap = new Map(weekdays.map((d) => [d._id, d]));

  return {
    currency,
    customers: total,
    returningCustomers: returning,
    repeatRate: total ? round2((returning / total) * 100) : null,
    averageOrdersPerCustomer: total ? round2(totalOrders / total) : null,
    averageSpendPerCustomer: total ? round2(totalSpend / total) : null,
    last30Days: { newCustomers: newLast30, returningCustomers: returningLast30 },
    guestOrders: guests,
    topCustomers: customers
      .sort((x, y) => y.spend - x.spend || y.orders - x.orders)
      .slice(0, topLimit)
      .map((c) => ({ name: c.name || "Customer", orders: c.orders, spend: round2(c.spend), lastOrderAt: c.lastOrderAt })),
    byWeekday: WEEKDAYS.map((day, i) => ({ day, orders: dayMap.get(i + 1)?.orders || 0, revenue: round2(dayMap.get(i + 1)?.revenue || 0) })),
  };
}

// ── Product performance ──────────────────────────────────────────────────
export const PERFORMANCE_PERIODS = [7, 30, 90, 365];

export async function getProductPerformance(userId, stores, { days = 30, now = new Date(), limit = 50 } = {}) {
  const currency = await mainCurrency(userId, stores);
  const since = new Date(now.getTime() - days * DAY);
  const [shopify, amazon] = await Promise.all([
    Order.aggregate([
      { $match: { ...shopifyScope(userId, stores), currency, shopifyCreatedAt: { $gte: since } } },
      { $unwind: "$lineItems" },
      {
        $group: {
          _id: { $ifNull: ["$lineItems.productId", "$lineItems.title"] },
          title: { $first: "$lineItems.title" },
          units: { $sum: "$lineItems.quantity" },
          revenue: { $sum: { $multiply: ["$lineItems.quantity", { $ifNull: ["$lineItems.price", 0] }] } },
          orders: { $addToSet: "$_id" },
        },
      },
    ]),
    AmazonOrder.aggregate([
      { $match: { ...amazonScope(userId), createdTime: { $gte: since } } },
      { $unwind: "$items" },
      { $match: { "items.cancelled": { $ne: true }, "items.unitPrice.currency": { $in: [currency, null] } } },
      {
        $group: {
          _id: { $ifNull: ["$items.sellerSku", "$items.asin"] },
          title: { $first: "$items.title" },
          asin: { $first: "$items.asin" },
          units: { $sum: "$items.quantityOrdered" },
          revenue: { $sum: { $multiply: [{ $ifNull: ["$items.quantityOrdered", 0] }, { $ifNull: ["$items.unitPrice.amount", 0] }] } },
          orders: { $addToSet: "$_id" },
        },
      },
    ]),
  ]);

  // Links Shopify rows to SmartSell's product page.
  const productIds = shopify.map((r) => r._id).filter((id) => typeof id === "string" && /^\d+$/.test(id));
  const local = productIds.length
    ? await Product.find({ user: userId, shopifyProductId: { $in: productIds } }).select("shopifyProductId").lean()
    : [];
  const localId = new Map(local.map((p) => [p.shopifyProductId, String(p._id)]));

  const rows = [
    ...shopify.map((r) => ({ marketplace: "shopify", key: String(r._id), title: r.title || "—", units: r.units || 0, revenue: round2(r.revenue), orders: r.orders.length, productId: localId.get(String(r._id)) || null })),
    ...amazon.map((r) => ({ marketplace: "amazon", key: String(r._id), title: r.title || r.asin || "—", sku: r._id, units: r.units || 0, revenue: round2(r.revenue), orders: r.orders.length, productId: null })),
  ].sort((x, y) => y.revenue - x.revenue || y.units - x.units);

  const totals = (m) => {
    const list = rows.filter((r) => r.marketplace === m);
    return { products: list.length, units: list.reduce((n, r) => n + r.units, 0), revenue: round2(list.reduce((n, r) => n + r.revenue, 0)) };
  };
  return { currency, days, byMarketplace: { shopify: totals("shopify"), amazon: totals("amazon") }, products: rows.slice(0, limit), totalProducts: rows.length };
}

// ── Business health score ────────────────────────────────────────────────
// Four parts, 0–100 each; parts with no data are left out of the average.
//   Sales trend   – revenue in the last 30 days vs the 30 before
//   Stock health  – tracked stock levels in stock (low counts half)
//   Sync health   – store sync results and recent sync/webhook errors
//   Cost coverage – share of units sold (90 days) that have a Cost per item
export async function getHealthScore(userId, stores, { now = new Date() } = {}) {
  const storeIds = stores.map((s) => s._id);
  const scope = shopifyScope(userId, stores);
  const d30 = new Date(now.getTime() - 30 * DAY);
  const d60 = new Date(now.getTime() - 60 * DAY);
  const d90 = new Date(now.getTime() - 90 * DAY);
  const currency = await mainCurrency(userId, stores);

  const [salesNow, salesBefore, levels, amazonAccounts, recentErrors, lines, costDocs] = await Promise.all([
    Order.aggregate([{ $match: { ...scope, currency, shopifyCreatedAt: { $gte: d30 } } }, { $group: { _id: null, r: { $sum: shopifyRevenue } } }]),
    Order.aggregate([{ $match: { ...scope, currency, shopifyCreatedAt: { $gte: d60, $lt: d30 } } }, { $group: { _id: null, r: { $sum: shopifyRevenue } } }]),
    Inventory.find({ user: userId, shopifyStore: { $in: storeIds }, disconnectedAt: null, available: { $type: "number" } }).select("available").lean(),
    AmazonAccount.find({ user: userId, environment: "production" }).select("status").lean(),
    SyncError.countDocuments({ user: userId, occurredAt: { $gte: new Date(now.getTime() - 7 * DAY) } }),
    Order.aggregate([
      { $match: { ...scope, currency, shopifyCreatedAt: { $gte: d90 } } },
      { $unwind: "$lineItems" },
      { $group: { _id: "$lineItems.variantId", units: { $sum: "$lineItems.quantity" } } },
    ]),
    Product.find({ user: userId, shopifyStore: { $in: storeIds } }).select("variantCosts").lean(),
  ]);

  const parts = [];
  const add = (key, label, score, detail, tip) => parts.push({ key, label, score: score === null ? null : Math.round(score), detail, tip: score !== null && score < 60 ? tip : null });

  const rNow = salesNow[0]?.r || 0;
  const rBefore = salesBefore[0]?.r || 0;
  if (rBefore > 0) {
    const change = ((rNow - rBefore) / rBefore) * 100;
    // +10% or better = 100, −50% or worse = 0.
    add("sales", "Sales trend", clamp(((change + 50) / 60) * 100), `${change >= 0 ? "+" : ""}${round2(change)}% vs the previous 30 days`, "Sales are down: check your best sellers and stock.");
  } else {
    add("sales", "Sales trend", rNow > 0 ? 100 : null, rNow > 0 ? "First sales in the last 30 days" : "Not enough sales history yet", null);
  }

  if (levels.length) {
    const out = levels.filter((l) => l.available <= 0).length;
    const low = levels.filter((l) => l.available > 0 && l.available <= LOW_STOCK_THRESHOLD).length;
    const ok = levels.length - out - low;
    add("stock", "Stock health", ((ok + low * 0.5) / levels.length) * 100, `${out} out of stock, ${low} low, ${ok} in stock`, "Restock products that are out of stock or low.");
  } else {
    add("stock", "Stock health", null, "No tracked stock levels", null);
  }

  const syncScores = [
    ...stores.map((s) => ({ success: 100, partial: 50, failed: 0 })[s.lastSyncStatus] ?? null).filter((x) => x !== null),
    ...amazonAccounts.map((a) => (a.status === "active" ? 100 : 0)),
  ];
  if (syncScores.length) {
    const base = syncScores.reduce((n, x) => n + x, 0) / syncScores.length;
    add("sync", "Sync health", clamp(base - recentErrors * 10), `${recentErrors} sync or webhook error${recentErrors === 1 ? "" : "s"} in the last 7 days`, "Fix the store connection on the Integrations page.");
  } else {
    add("sync", "Sync health", null, "No synced store yet", null);
  }

  const unitCost = new Set();
  for (const doc of costDocs) for (const [variantId, cost] of Object.entries(doc.variantCosts || {})) if (cost !== null && cost !== undefined) unitCost.add(String(variantId));
  const costed = lines.filter((l) => l._id && unitCost.has(String(l._id))).reduce((n, l) => n + l.units, 0);
  const totalUnits = lines.reduce((n, l) => n + l.units, 0);
  const coverage = roiOf({ costedUnits: costed, unitsWithoutCost: totalUnits - costed });
  add(
    "costs",
    "Cost coverage",
    totalUnits ? (costed / totalUnits) * 100 : null,
    totalUnits ? `${costed} of ${totalUnits} units sold have a cost` : "No units sold in the last 90 days",
    "Add Cost per item to your products so profit and ROI are accurate.",
  );

  const scored = parts.filter((p) => p.score !== null);
  const score = scored.length ? Math.round(scored.reduce((n, p) => n + p.score, 0) / scored.length) : null;
  return {
    score,
    grade: score === null ? null : score >= 80 ? "good" : score >= 60 ? "fair" : "needs_attention",
    parts,
    costCoverageStatus: coverage.status,
  };
}
