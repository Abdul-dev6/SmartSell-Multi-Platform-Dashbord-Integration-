import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import Shopifystore from "@/models/ShopifyStore";
import Inventory from "@/models/Inventory";
import AmazonOrder from "@/models/AmazonOrder";
import Notification from "@/models/Notification";
import { linkStore } from "@/lib/shopify/stores";
import { linkAmazonAccount } from "@/lib/amazon/accounts";
import { upsertShopifyOrders } from "@/lib/shopify/ordersync";
import { upsertShopifyProducts } from "@/lib/shopify/syncProduct";
import { getActiveStores } from "@/lib/catalog";
import { getCustomerInsights, getHealthScore, getProductPerformance, getWeeklySales, mondaysBefore } from "@/lib/analytics/insights";
import { getOrder, listOrders, parseOrderQuery } from "@/lib/orders/list";
import { stockAlertKind, alertNewOrder, alertStockChange } from "@/lib/alerts";
import { createUser, resetDatabase, sessionCookieFor } from "./helpers/db";
import { shopifyOrder, shopifyProduct } from "./helpers/fakeShopify";
import * as ordersRoute from "@/app/api/orders/route";
import * as orderItemRoute from "@/app/api/orders/[id]/route";
import * as weeklyRoute from "@/app/api/analytics/weekly/route";
import * as customersRoute from "@/app/api/analytics/customers/route";
import * as productsRoute from "@/app/api/analytics/products/route";
import * as healthRoute from "@/app/api/analytics/health/route";

const BASE = "http://localhost:3000";
const get = (url, cookie) => new NextRequest(`${BASE}${url}`, { headers: cookie ? { cookie } : {} });
const NOW = new Date("2026-11-25T12:00:00Z"); // a Wednesday

async function seller() {
  const user = await createUser();
  const store = await linkStore({ userId: user._id, shop: `s${Math.floor(Math.random() * 1e9)}.myshopify.com`, accessToken: "t", scope: "write_products" });
  await Shopifystore.updateOne({ _id: store._id }, { $set: { timezone: "UTC", currency: "USD", lastSyncStatus: "success" } });
  return { user, store, cookie: sessionCookieFor(user) };
}

const order = (id, { at, total, email, name, lines, cancelled = false, fulfillment = null }) =>
  shopifyOrder(id, {
    created_at: at,
    currency: "USD",
    current_total_price: String(total),
    customer: email || name ? { email, first_name: name } : null,
    cancelled_at: cancelled ? at : null,
    fulfillment_status: fulfillment,
    line_items: lines || [{ product_id: 1, variant_id: 10, quantity: 1, price: String(total), fulfillable_quantity: 0, title: "Mug" }],
  });

async function amazonOrder(user, { orderId, at, amount, status = "SHIPPED", environment = "production", items }) {
  const account = await linkAmazonAccount({ userId: user._id, environment: "sandbox", sellingPartnerId: `A1${Math.floor(Math.random() * 1e6)}`, marketplaceIds: ["ATVPDKIKX0DER"], refreshToken: "Atzr|x" });
  return AmazonOrder.create({
    user: user._id,
    amazonAccount: account._id,
    environment,
    orderId,
    createdTime: new Date(at),
    status,
    total: { amount, currency: "USD" },
    items: items || [{ orderItemId: "1", sellerSku: "AMZ-1", asin: "B000", title: "Amazon Mug", quantityOrdered: 2, unitPrice: { amount: amount / 2, currency: "USD" } }],
  });
}

beforeEach(async () => {
  await resetDatabase();
  await Promise.all([Shopifystore.init(), AmazonOrder.init()]);
});

describe("weekly sales", () => {
  it("lists local Mondays", () => {
    expect(mondaysBefore(NOW, "UTC", 3)).toEqual(["2026-11-09", "2026-11-16", "2026-11-23"]);
    // Late Sunday in UTC is already Monday in Karachi.
    expect(mondaysBefore(new Date("2026-11-29T20:00:00Z"), "Asia/Karachi", 1)).toEqual(["2026-11-30"]);
  });

  it("groups Shopify and production Amazon revenue by week, leaving out cancelled and sandbox orders", async () => {
    const { user, store } = await seller();
    await upsertShopifyOrders(store, [
      order(1, { at: "2026-11-24T10:00:00Z", total: 30 }),
      order(2, { at: "2026-11-17T10:00:00Z", total: 20 }),
      order(3, { at: "2026-11-24T11:00:00Z", total: 99, cancelled: true }),
    ]);
    await amazonOrder(user, { orderId: "111-1", at: "2026-11-23T09:00:00Z", amount: 10 });
    await amazonOrder(user, { orderId: "111-2", at: "2026-11-23T09:00:00Z", amount: 500, environment: "sandbox" });
    await amazonOrder(user, { orderId: "111-3", at: "2026-11-23T09:00:00Z", amount: 70, status: "CANCELLED" });

    const weekly = await getWeeklySales(user._id, await getActiveStores(user._id), { weeks: 3, now: NOW });
    expect(weekly.weeks.map((w) => [w.weekStart, w.shopify, w.amazon, w.orders])).toEqual([
      ["2026-11-09", 0, 0, 0],
      ["2026-11-16", 20, 0, 1],
      ["2026-11-23", 30, 10, 2],
    ]);
    expect(weekly.change).toBe(100);
  });
});

describe("customer insights", () => {
  it("counts customers, repeat buyers and top spenders from Shopify orders", async () => {
    const { user, store } = await seller();
    await upsertShopifyOrders(store, [
      order(1, { at: "2026-09-01T10:00:00Z", total: 50, email: "ann@x.com", name: "Ann" }),
      order(2, { at: "2026-11-20T10:00:00Z", total: 70, email: "ANN@x.com", name: "Ann" }),
      order(3, { at: "2026-11-21T10:00:00Z", total: 20, email: "bob@x.com", name: "Bob" }),
      order(4, { at: "2026-11-22T10:00:00Z", total: 5 }),
    ]);
    const c = await getCustomerInsights(user._id, await getActiveStores(user._id), { now: NOW });
    expect(c).toMatchObject({ customers: 2, returningCustomers: 1, repeatRate: 50, averageOrdersPerCustomer: 1.5, averageSpendPerCustomer: 70, guestOrders: 1 });
    expect(c.last30Days).toEqual({ newCustomers: 1, returningCustomers: 1 });
    expect(c.topCustomers.map((t) => [t.name, t.orders, t.spend])).toEqual([["Ann", 2, 120], ["Bob", 1, 20]]);
    expect(c.topCustomers[0]).not.toHaveProperty("email");
    expect(c.byWeekday.find((d) => d.day === "Fri").orders).toBe(1);
  });
});

describe("product performance", () => {
  it("ranks Shopify and Amazon products by revenue for the period", async () => {
    const { user, store } = await seller();
    await upsertShopifyProducts(store, [shopifyProduct(1, { variants: [{ id: 10, inventory_item_id: 100 }] })]);
    await upsertShopifyOrders(store, [
      order(1, { at: "2026-11-20T10:00:00Z", total: 30, lines: [{ product_id: 1, variant_id: 10, quantity: 3, price: "10.00", title: "Mug" }] }),
      order(2, { at: "2026-08-01T10:00:00Z", total: 99, lines: [{ product_id: 1, variant_id: 10, quantity: 9, price: "11.00", title: "Mug" }] }),
    ]);
    await amazonOrder(user, { orderId: "111-9", at: "2026-11-21T10:00:00Z", amount: 50 });
    const p = await getProductPerformance(user._id, await getActiveStores(user._id), { days: 30, now: NOW });
    expect(p.products.map((r) => [r.marketplace, r.title, r.units, r.revenue, r.orders])).toEqual([
      ["amazon", "Amazon Mug", 2, 50, 1],
      ["shopify", "Mug", 3, 30, 1],
    ]);
    expect(p.products[1].productId).toMatch(/^[0-9a-f]{24}$/);
    expect(p.byMarketplace).toEqual({ shopify: { products: 1, units: 3, revenue: 30 }, amazon: { products: 1, units: 2, revenue: 50 } });
  });
});

describe("health score", () => {
  it("averages sales trend, stock, sync and cost coverage", async () => {
    const { user, store } = await seller();
    await upsertShopifyProducts(store, [shopifyProduct(1, { variants: [{ id: 10, inventory_item_id: 100, unit_cost: 2 }] })]);
    await upsertShopifyOrders(store, [
      order(1, { at: "2026-11-20T10:00:00Z", total: 120 }),
      order(2, { at: "2026-10-10T10:00:00Z", total: 100 }),
    ]);
    await Inventory.create([
      { user: user._id, shopifyStore: store._id, inventoryItemId: "100", locationId: "1", available: 50 },
      { user: user._id, shopifyStore: store._id, inventoryItemId: "100", locationId: "2", available: 0 },
    ]);
    const h = await getHealthScore(user._id, await getActiveStores(user._id), { now: NOW });
    const part = (k) => h.parts.find((p) => p.key === k);
    expect(part("sales").score).toBe(100); // +20%
    expect(part("stock").score).toBe(50);
    expect(part("stock").tip).toMatch(/Restock/);
    expect(part("sync").score).toBe(100);
    expect(part("costs").score).toBe(100);
    expect(h.score).toBe(88);
    expect(h.grade).toBe("good");
  });

  it("leaves out parts with no data", async () => {
    const { user } = await seller();
    const h = await getHealthScore(user._id, await getActiveStores(user._id), { now: NOW });
    expect(h.parts.filter((p) => p.score !== null).map((p) => p.key)).toEqual(["sync"]);
  });
});

describe("orders list", () => {
  it("merges Shopify and production Amazon orders, newest first, with filters", async () => {
    const { user, store, cookie } = await seller();
    await upsertShopifyOrders(store, [
      order(1, { at: "2026-11-20T10:00:00Z", total: 30, name: "Ann", fulfillment: "fulfilled" }),
      order(2, { at: "2026-11-22T10:00:00Z", total: 20, name: "Bob" }),
    ]);
    await amazonOrder(user, { orderId: "111-1", at: "2026-11-21T10:00:00Z", amount: 10, status: "UNSHIPPED" });
    await amazonOrder(user, { orderId: "111-2", at: "2026-11-23T10:00:00Z", amount: 10, environment: "sandbox" });

    const all = await listOrders(user._id, parseOrderQuery(new URLSearchParams()));
    expect(all.orders.map((o) => [o.marketplace, o.status])).toEqual([["shopify", "unfulfilled"], ["amazon", "unfulfilled"], ["shopify", "fulfilled"]]);
    expect(all.counts).toEqual({ shopify: 2, amazon: 1, daraz: 0 });

    const paged = await listOrders(user._id, parseOrderQuery(new URLSearchParams("limit=1&page=2")));
    expect(paged.orders.map((o) => o.marketplace)).toEqual(["amazon"]);
    expect((await listOrders(user._id, parseOrderQuery(new URLSearchParams("status=fulfilled")))).total).toBe(1);
    expect((await listOrders(user._id, parseOrderQuery(new URLSearchParams("marketplace=amazon")))).total).toBe(1);
    expect((await listOrders(user._id, parseOrderQuery(new URLSearchParams("q=bob")))).orders[0].customer).toBe("Bob");
    expect((await listOrders(user._id, parseOrderQuery(new URLSearchParams("from=2026-11-21&to=2026-11-21")))).orders.map((o) => o.number)).toEqual(["111-1"]);

    const res = await ordersRoute.GET(get("/api/orders?status=bogus", cookie));
    expect(res.status).toBe(400);
    expect((await ordersRoute.GET(get("/api/orders?q=.*", cookie))).status).toBe(200);
  });

  it("shows only the user's own orders, and nothing without a session", async () => {
    const a = await seller();
    const b = await seller();
    await upsertShopifyOrders(a.store, [order(1, { at: "2026-11-20T10:00:00Z", total: 30, name: "Ann" })]);
    const mine = await listOrders(a.user._id, parseOrderQuery(new URLSearchParams()));
    const id = mine.orders[0].id;
    expect((await getOrder(a.user._id, "shopify", id)).lineItems).toHaveLength(1);
    expect(await getOrder(b.user._id, "shopify", id)).toBeNull();
    expect((await orderItemRoute.GET(get(`/api/orders/${id}?marketplace=shopify`, b.cookie), { params: Promise.resolve({ id }) })).status).toBe(404);
    expect((await listOrders(b.user._id, parseOrderQuery(new URLSearchParams()))).total).toBe(0);

    for (const route of [ordersRoute, weeklyRoute, customersRoute, productsRoute, healthRoute]) {
      expect((await route.GET(get("/api/x"))).status).toBe(401);
    }
    expect((await orderItemRoute.GET(get(`/api/orders/${id}`), { params: Promise.resolve({ id }) })).status).toBe(401);
  });

  it("analytics routes validate their input", async () => {
    const { cookie } = await seller();
    expect((await weeklyRoute.GET(get("/api/analytics/weekly?weeks=99", cookie))).status).toBe(400);
    expect((await productsRoute.GET(get("/api/analytics/products?days=5", cookie))).status).toBe(400);
    for (const route of [weeklyRoute, customersRoute, productsRoute, healthRoute]) {
      expect((await route.GET(get("/api/x", cookie))).status).toBe(200);
    }
  });
});

describe("smart notifications", () => {
  it("alerts when stock crosses into low or out, not while it stays there", () => {
    expect(stockAlertKind(20, 8)).toBe("low");
    expect(stockAlertKind(8, 5)).toBeNull();
    expect(stockAlertKind(5, 0)).toBe("out");
    expect(stockAlertKind(0, 0)).toBeNull();
    expect(stockAlertKind(0, 3)).toBeNull();
    expect(stockAlertKind(3, 20)).toBeNull();
    expect(stockAlertKind(null, 2)).toBe("low");
    expect(stockAlertKind(5, null)).toBeNull();
  });

  it("writes new-order and stock notifications without customer data", async () => {
    const { user, store } = await seller();
    await upsertShopifyProducts(store, [shopifyProduct(1, { title: "Blue Mug", variants: [{ id: 10, inventory_item_id: 100 }] })]);
    await alertNewOrder(store, { name: "#1001", current_total_price: "50.00", currency: "USD", line_items: [{ quantity: 2 }], customer: { email: "ann@x.com", first_name: "Ann" } });
    await alertStockChange(store, { inventory_item_id: 100, location_id: 1, available: 0 }, 4);
    const notes = await Notification.find({ user: user._id }).sort({ createdAt: 1 }).lean();
    expect(notes.map((n) => [n.type, n.title, n.message])).toEqual([
      ["info", "New order #1001", "$50.00 · 2 items"],
      ["error", "Out of stock: Blue Mug", "No units left."],
    ]);
    expect(JSON.stringify(notes)).not.toMatch(/ann/i);
  });
});
