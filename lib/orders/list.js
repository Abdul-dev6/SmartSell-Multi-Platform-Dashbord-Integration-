import mongoose from "mongoose";
import Order from "@/models/Order";
import AmazonOrder from "@/models/AmazonOrder";
import DarazOrder from "@/models/DarazOrder";

// One Orders list across Shopify, Amazon and Daraz. Every query is scoped to
// the signed-in user. Amazon: production accounts only (sandbox data is test
// data). Daraz: the shop the seller has connected; orders of a demo (mock)
// shop are marked isMock so the page can label them. No buyer data exists for
// Amazon orders; Shopify orders carry the customer's name and email, and Daraz
// orders only the buyer's first name, all already stored by SmartSell.

export const ORDER_STATUSES = ["unfulfilled", "partial", "fulfilled", "cancelled"];
export const ORDER_MARKETPLACES = ["shopify", "amazon", "daraz"];
const MAX_PAGE = 400;
const MAX_LIMIT = 100;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export class OrdersInputError extends Error {
  constructor(message, field) {
    super(message);
    this.name = "OrdersInputError";
    this.field = field;
  }
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function int(value, { field, min, max, fallback }) {
  if (value === null || value === undefined || value === "") return fallback;
  if (!/^\d{1,6}$/.test(String(value))) throw new OrdersInputError(`Invalid ${field}.`, field);
  const n = Number(value);
  if (n < min || n > max) throw new OrdersInputError(`${field} must be between ${min} and ${max}.`, field);
  return n;
}

function day(value, field, { endOfDay = false } = {}) {
  if (!value) return null;
  if (typeof value !== "string" || !DATE_RE.test(value)) throw new OrdersInputError(`Invalid ${field} date.`, field);
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  if (Number.isNaN(date.getTime())) throw new OrdersInputError(`Invalid ${field} date.`, field);
  return date;
}

// Validates query-string input (URLSearchParams or a plain object).
export function parseOrderQuery(params) {
  const get = (k) => (typeof params?.get === "function" ? params.get(k) : params?.[k]);
  const q = typeof get("q") === "string" ? get("q").trim() : "";
  if (q.length > 100) throw new OrdersInputError("Search must be at most 100 characters.", "q");
  const marketplace = get("marketplace") || "all";
  if (marketplace !== "all" && !ORDER_MARKETPLACES.includes(marketplace)) throw new OrdersInputError("Invalid marketplace.", "marketplace");
  const status = get("status") || "all";
  if (status !== "all" && !ORDER_STATUSES.includes(status)) throw new OrdersInputError("Invalid status.", "status");
  const from = day(get("from"), "from");
  const to = day(get("to"), "to", { endOfDay: true });
  if (from && to && from > to) throw new OrdersInputError("The start date is after the end date.", "from");
  return {
    q,
    marketplace,
    status,
    from,
    to,
    page: int(get("page"), { field: "page", min: 1, max: MAX_PAGE, fallback: 1 }),
    limit: int(get("limit"), { field: "limit", min: 1, max: MAX_LIMIT, fallback: 25 }),
  };
}

const range = (field, from, to) => (from || to ? { [field]: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {});

const SHOPIFY_STATUS = {
  cancelled: { cancelledAt: { $ne: null } },
  fulfilled: { cancelledAt: null, fulfillmentStatus: "fulfilled" },
  partial: { cancelledAt: null, fulfillmentStatus: "partial" },
  unfulfilled: { cancelledAt: null, fulfillmentStatus: { $in: [null, "unfulfilled"] } },
};
const AMAZON_STATUS = {
  cancelled: { status: "CANCELLED" },
  fulfilled: { status: "SHIPPED" },
  partial: { status: "PARTIALLY_SHIPPED" },
  unfulfilled: { status: { $nin: ["CANCELLED", "SHIPPED", "PARTIALLY_SHIPPED"] } },
};

// Daraz statuses: pending → packed → ready_to_ship → shipped → delivered,
// or canceled / returned / failed. Returned and failed orders have their own
// labels and appear only under "all".
const DARAZ_STATUS = {
  cancelled: { status: "canceled" },
  fulfilled: { status: { $in: ["shipped", "delivered"] } },
  partial: { status: { $in: [] } },
  unfulfilled: { status: { $in: ["pending", "packed", "ready_to_ship"] } },
};

function shopifyFilter(userId, { q, status, from, to }) {
  const filter = { user: userId, deletedAt: null, ...range("shopifyCreatedAt", from, to), ...(status !== "all" ? SHOPIFY_STATUS[status] : {}) };
  if (q) {
    const re = { $regex: escapeRegex(q), $options: "i" };
    filter.$or = [{ name: re }, { orderNumber: re }, { "customer.name": re }, { "lineItems.title": re }, { "lineItems.sku": re }];
  }
  return filter;
}

function amazonFilter(userId, { q, status, from, to }) {
  const filter = { user: userId, environment: "production", ...range("createdTime", from, to), ...(status !== "all" ? AMAZON_STATUS[status] : {}) };
  if (q) {
    const re = { $regex: escapeRegex(q), $options: "i" };
    filter.$or = [{ orderId: re }, { "items.title": re }, { "items.sellerSku": re }];
  }
  return filter;
}

function darazFilter(userId, { q, status, from, to }) {
  const filter = { user: userId, ...range("createdAtDaraz", from, to), ...(status !== "all" ? DARAZ_STATUS[status] : {}) };
  if (q) {
    const re = { $regex: escapeRegex(q), $options: "i" };
    filter.$or = [{ orderId: re }, { orderNumber: re }, { customerName: re }, { "items.name": re }, { "items.sku": re }];
  }
  return filter;
}

export function shopifyStatusOf(order) {
  if (order.cancelledAt) return "cancelled";
  if (order.fulfillmentStatus === "fulfilled") return "fulfilled";
  if (order.fulfillmentStatus === "partial") return "partial";
  if (order.fulfillmentStatus === "restocked") return "restocked";
  return "unfulfilled";
}

export function amazonStatusOf(order) {
  return { CANCELLED: "cancelled", SHIPPED: "fulfilled", PARTIALLY_SHIPPED: "partial" }[order.status] || "unfulfilled";
}

export function darazStatusOf(order) {
  return (
    { canceled: "cancelled", shipped: "fulfilled", delivered: "fulfilled", returned: "returned", failed: "failed" }[order.status] ||
    "unfulfilled"
  );
}

const SHOPIFY_LIST_FIELDS = "name orderNumber customer.name lineItems.title lineItems.quantity currentTotalPrice totalPrice currency financialStatus fulfillmentStatus cancelledAt shopifyCreatedAt";
const AMAZON_LIST_FIELDS = "orderId createdTime status total items.title items.quantityOrdered fulfilledBy";
const DARAZ_LIST_FIELDS = "orderId orderNumber status customerName price paymentMethod items.name items.quantity createdAtDaraz isMock";
// Daraz Pakistan reports prices in rupees.
const DARAZ_CURRENCY = "PKR";

function toShopifyRow(o) {
  const items = o.lineItems || [];
  return {
    id: String(o._id),
    marketplace: "shopify",
    number: o.name || (o.orderNumber ? `#${o.orderNumber}` : "—"),
    date: o.shopifyCreatedAt || null,
    customer: o.customer?.name || null,
    itemCount: items.reduce((n, l) => n + (Number(l.quantity) || 0), 0),
    firstItem: items[0]?.title || null,
    lineCount: items.length,
    total: o.currentTotalPrice ?? o.totalPrice ?? null,
    currency: o.currency || null,
    status: shopifyStatusOf(o),
    paymentStatus: o.financialStatus || null,
  };
}

function toAmazonRow(o) {
  const items = o.items || [];
  return {
    id: String(o._id),
    marketplace: "amazon",
    number: o.orderId,
    date: o.createdTime || null,
    customer: null,
    itemCount: items.reduce((n, l) => n + (Number(l.quantityOrdered) || 0), 0),
    firstItem: items[0]?.title || null,
    lineCount: items.length,
    total: o.total?.amount ?? null,
    currency: o.total?.currency || null,
    status: amazonStatusOf(o),
    paymentStatus: o.status === "PENDING" ? "pending" : null,
    fulfilledBy: o.fulfilledBy || null,
  };
}

function toDarazRow(o) {
  const items = o.items || [];
  return {
    id: String(o._id),
    marketplace: "daraz",
    number: o.orderNumber || o.orderId,
    date: o.createdAtDaraz || null,
    customer: o.customerName || null,
    itemCount: items.reduce((n, l) => n + (Number(l.quantity) || 1), 0),
    firstItem: items[0]?.name || null,
    lineCount: items.length,
    total: o.price ?? null,
    currency: DARAZ_CURRENCY,
    status: darazStatusOf(o),
    paymentStatus: o.paymentMethod || null,
    isMock: Boolean(o.isMock),
  };
}

// Newest first, across all marketplaces.
export async function listOrders(userId, query) {
  const { marketplace, page, limit } = query;
  const window = page * limit;
  const wantShopify = marketplace === "all" || marketplace === "shopify";
  const wantAmazon = marketplace === "all" || marketplace === "amazon";
  const wantDaraz = marketplace === "all" || marketplace === "daraz";
  const sFilter = shopifyFilter(userId, query);
  const aFilter = amazonFilter(userId, query);
  const dFilter = darazFilter(userId, query);

  const [sTotal, aTotal, dTotal, sRows, aRows, dRows] = await Promise.all([
    wantShopify ? Order.countDocuments(sFilter) : 0,
    wantAmazon ? AmazonOrder.countDocuments(aFilter) : 0,
    wantDaraz ? DarazOrder.countDocuments(dFilter) : 0,
    wantShopify ? Order.find(sFilter).select(SHOPIFY_LIST_FIELDS).sort({ shopifyCreatedAt: -1, _id: -1 }).limit(window).lean() : [],
    wantAmazon ? AmazonOrder.find(aFilter).select(AMAZON_LIST_FIELDS).sort({ createdTime: -1, _id: -1 }).limit(window).lean() : [],
    wantDaraz ? DarazOrder.find(dFilter).select(DARAZ_LIST_FIELDS).sort({ createdAtDaraz: -1, _id: -1 }).limit(window).lean() : [],
  ]);

  const rows = [...sRows.map(toShopifyRow), ...aRows.map(toAmazonRow), ...dRows.map(toDarazRow)]
    .sort((a, b) => (new Date(b.date || 0) - new Date(a.date || 0)) || b.id.localeCompare(a.id))
    .slice((page - 1) * limit, window);

  return {
    total: sTotal + aTotal + dTotal,
    page,
    limit,
    counts: { shopify: sTotal, amazon: aTotal, daraz: dTotal },
    orders: rows,
  };
}

// One order with its line items. `marketplace` picks the collection; the
// order must belong to the user (otherwise null, the same as not found).
export async function getOrder(userId, marketplace, id) {
  if (!mongoose.isValidObjectId(id) || !/^[0-9a-f]{24}$/i.test(String(id))) return null;
  if (marketplace === "shopify") {
    const o = await Order.findOne({ _id: id, user: userId, deletedAt: null }).lean();
    if (!o) return null;
    return {
      ...toShopifyRow(o),
      customerEmail: o.customer?.email || null,
      subtotal: o.subtotalPrice ?? null,
      tax: o.totalTax ?? null,
      discounts: o.totalDiscounts ?? null,
      fees: o.shopifyFees ?? null,
      lineItems: (o.lineItems || []).map((l) => ({
        title: l.title || null,
        variant: l.variantTitle && l.variantTitle !== "Default Title" ? l.variantTitle : null,
        sku: l.sku || null,
        quantity: l.quantity ?? 0,
        price: l.price ?? null,
        toShip: l.fulfillableQuantity ?? null,
      })),
    };
  }
  if (marketplace === "amazon") {
    const o = await AmazonOrder.findOne({ _id: id, user: userId, environment: "production" }).lean();
    if (!o) return null;
    return {
      ...toAmazonRow(o),
      salesChannel: o.salesChannel || null,
      lineItems: (o.items || []).map((l) => ({
        title: l.title || null,
        variant: null,
        sku: l.sellerSku || null,
        asin: l.asin || null,
        quantity: l.quantityOrdered ?? 0,
        price: l.unitPrice?.amount ?? null,
        toShip: l.quantityUnfulfilled ?? null,
        cancelled: Boolean(l.cancelled),
      })),
    };
  }
  if (marketplace === "daraz") {
    const o = await DarazOrder.findOne({ _id: id, user: userId }).lean();
    if (!o) return null;
    return {
      ...toDarazRow(o),
      lineItems: (o.items || []).map((l) => ({
        title: l.name || null,
        variant: null,
        sku: l.sku || null,
        quantity: l.quantity ?? 1,
        price: l.price ?? null,
        cancelled: l.status === "canceled",
      })),
    };
  }
  return null;
}
