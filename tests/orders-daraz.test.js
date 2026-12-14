import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import Shopifystore from "@/models/ShopifyStore";
import DarazOrder from "@/models/DarazOrder";
import { linkStore } from "@/lib/shopify/stores";
import { upsertShopifyOrders } from "@/lib/shopify/ordersync";
import { darazStatusOf, getOrder, listOrders, parseOrderQuery } from "@/lib/orders/list";
import { createUser, resetDatabase, sessionCookieFor } from "./helpers/db";
import { shopifyOrder } from "./helpers/fakeShopify";
import * as ordersRoute from "@/app/api/orders/route";
import * as orderItemRoute from "@/app/api/orders/[id]/route";

const BASE = "http://localhost:3000";
const get = (url, cookie) => new NextRequest(`${BASE}${url}`, { headers: cookie ? { cookie } : {} });
const list = (userId, qs = "") => listOrders(userId, parseOrderQuery(new URLSearchParams(qs)));

async function seller() {
  const user = await createUser();
  const store = await linkStore({ userId: user._id, shop: `s${Math.floor(Math.random() * 1e9)}.myshopify.com`, accessToken: "t", scope: "write_products" });
  await Shopifystore.updateOne({ _id: store._id }, { $set: { timezone: "UTC", currency: "USD", lastSyncStatus: "success" } });
  return { user, store, cookie: sessionCookieFor(user) };
}

const darazOrder = (user, { orderId, at, status = "pending", price = 1500, name = "Ali", isMock = false }) =>
  DarazOrder.create({
    user: user._id,
    darazAccount: new mongoose.Types.ObjectId(),
    orderId,
    orderNumber: `DZ-${orderId}`,
    status,
    customerName: name,
    price,
    paymentMethod: "COD",
    items: [{ orderItemId: `${orderId}-1`, name: "Cotton Kurta", sku: "KURTA-M", quantity: 2, price: price / 2, status }],
    createdAtDaraz: new Date(at),
    isMock,
  });

beforeEach(async () => {
  await resetDatabase();
  await Promise.all([Shopifystore.init(), DarazOrder.init()]);
});

describe("Daraz orders in the unified orders list", () => {
  it("maps Daraz statuses onto the shared ones", () => {
    expect(["pending", "packed", "ready_to_ship", "shipped", "delivered", "canceled", "returned", "failed"].map((status) => darazStatusOf({ status }))).toEqual([
      "unfulfilled", "unfulfilled", "unfulfilled", "fulfilled", "fulfilled", "cancelled", "returned", "failed",
    ]);
  });

  it("merges Daraz with Shopify orders, newest first, and filters by marketplace, status, search and date", async () => {
    const { user, store, cookie } = await seller();
    await upsertShopifyOrders(store, [
      shopifyOrder(1, { created_at: "2026-11-20T10:00:00Z", currency: "USD", current_total_price: "30", customer: { first_name: "Ann" }, line_items: [{ product_id: 1, variant_id: 10, quantity: 1, price: "30", title: "Mug" }] }),
    ]);
    await darazOrder(user, { orderId: "501", at: "2026-11-22T10:00:00Z", status: "delivered", name: "Sara" });
    await darazOrder(user, { orderId: "502", at: "2026-11-21T10:00:00Z", status: "pending", isMock: true });

    const all = await list(user._id);
    expect(all.orders.map((o) => [o.marketplace, o.status])).toEqual([
      ["daraz", "fulfilled"],
      ["daraz", "unfulfilled"],
      ["shopify", "unfulfilled"],
    ]);
    expect(all.orders.slice(0, 2).map((o) => o.number)).toEqual(["DZ-501", "DZ-502"]);
    expect(all.counts).toEqual({ shopify: 1, amazon: 0, daraz: 2 });
    expect(all.orders[0]).toMatchObject({ customer: "Sara", total: 1500, currency: "PKR", itemCount: 2, firstItem: "Cotton Kurta", isMock: false });
    expect(all.orders[1].isMock).toBe(true);

    expect((await list(user._id, "marketplace=daraz")).total).toBe(2);
    expect((await list(user._id, "marketplace=shopify")).total).toBe(1);
    expect((await list(user._id, "marketplace=daraz&status=fulfilled")).orders.map((o) => o.number)).toEqual(["DZ-501"]);
    expect((await list(user._id, "marketplace=daraz&status=partial")).total).toBe(0);
    expect((await list(user._id, "q=kurta-m")).total).toBe(2);
    expect((await list(user._id, "q=sara")).orders.map((o) => o.number)).toEqual(["DZ-501"]);
    expect((await list(user._id, "from=2026-11-21&to=2026-11-21")).orders.map((o) => o.number)).toEqual(["DZ-502"]);

    const res = await ordersRoute.GET(get("/api/orders?marketplace=daraz", cookie));
    expect(res.status).toBe(200);
    expect((await res.json()).total).toBe(2);
    expect((await ordersRoute.GET(get("/api/orders?marketplace=ebay", cookie))).status).toBe(400);
  });

  it("shows a Daraz order's details only to its owner", async () => {
    const a = await seller();
    const b = await seller();
    const created = await darazOrder(a.user, { orderId: "601", at: "2026-11-22T10:00:00Z", status: "canceled" });
    const id = String(created._id);

    const mine = await getOrder(a.user._id, "daraz", id);
    expect(mine).toMatchObject({ marketplace: "daraz", number: "DZ-601", status: "cancelled", paymentStatus: "COD" });
    expect(mine.lineItems).toEqual([{ title: "Cotton Kurta", variant: null, sku: "KURTA-M", quantity: 2, price: 750, cancelled: true }]);

    expect(await getOrder(b.user._id, "daraz", id)).toBeNull();
    expect((await orderItemRoute.GET(get(`/api/orders/${id}?marketplace=daraz`, b.cookie), { params: Promise.resolve({ id }) })).status).toBe(404);
    expect((await orderItemRoute.GET(get(`/api/orders/${id}?marketplace=daraz`, a.cookie), { params: Promise.resolve({ id }) })).status).toBe(200);
    expect((await list(b.user._id)).total).toBe(0);
  });
});
