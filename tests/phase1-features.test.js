import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Product from "@/models/Product";
import Task from "@/models/Task";
import Notification from "@/models/Notification";
import Shopifystore from "@/models/ShopifyStore";
import { linkStore } from "@/lib/shopify/stores";
import { validateTask } from "@/lib/tasks";
import { amazonPrefillFromProduct } from "@/components/dashboard/amazon/prefillFromShopify";
import { isBulkSelectable } from "@/components/dashboard/products/ProductTable";
import { createUser, resetDatabase, sessionCookieFor } from "./helpers/db";
import { fakeShopifyStore } from "./helpers/fakeShopify";

const shopify = vi.hoisted(() => ({ current: null }));
vi.mock("@/lib/shopify/client", () => ({ createClient: () => shopify.current }));

const tasksRoute = await import("@/app/api/tasks/route");
const taskItemRoute = await import("@/app/api/tasks/[id]/route");
const bulkRoute = await import("@/app/api/products/bulk/route");
const { createProduct } = await import("@/lib/products/service");

const BASE = "http://localhost:3000";
const req = (method, path, cookie, body) =>
  new NextRequest(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = (id) => ({ params: Promise.resolve({ id: String(id) }) });

async function seller() {
  const user = await createUser();
  const store = await linkStore({ userId: user._id, shop: `s${Math.floor(Math.random() * 1e9)}.myshopify.com`, accessToken: "t", scope: "write_products" });
  await Shopifystore.updateOne({ _id: store._id }, { $set: { timezone: "UTC", currency: "USD" } });
  shopify.current = fakeShopifyStore();
  return { user, store, cookie: sessionCookieFor(user) };
}

beforeEach(async () => {
  await resetDatabase();
  await Promise.all([Product.init(), Shopifystore.init(), Task.init()]);
});

describe("tasks", () => {
  it("validates input and ignores unknown fields", () => {
    expect(validateTask({ title: "  Restock  ", dueDate: "2026-12-01", priority: "high", user: "x" }).value).toEqual({ title: "Restock", dueDate: "2026-12-01", priority: "high" });
    expect(validateTask({}).errors.title).toBeDefined();
    expect(validateTask({ title: "x".repeat(121) }).errors.title).toBeDefined();
    expect(validateTask({ title: "a", dueDate: "2026-13-01" }).errors.dueDate).toBeDefined();
    expect(validateTask({ title: "a", priority: "urgent" }).errors.priority).toBeDefined();
    expect(validateTask({ done: "yes" }, { mode: "update" }).errors.done).toBeDefined();
    expect(validateTask({}, { mode: "update" }).errors.body).toBeDefined();
  });

  it("creates, lists, completes and deletes the user's own tasks only", async () => {
    const a = await seller();
    const b = await seller();
    const created = await (await tasksRoute.POST(req("POST", "/api/tasks", a.cookie, { title: "Restock mugs", dueDate: "2026-12-01", priority: "high" }))).json();
    expect(created.task).toMatchObject({ title: "Restock mugs", dueDate: "2026-12-01", priority: "high", done: false });
    await tasksRoute.POST(req("POST", "/api/tasks", a.cookie, { title: "No date" }));
    expect((await tasksRoute.POST(req("POST", "/api/tasks", a.cookie, { title: "" }))).status).toBe(400);

    const list = await (await tasksRoute.GET(req("GET", "/api/tasks", a.cookie))).json();
    expect(list.data.map((t) => t.title)).toEqual(["Restock mugs", "No date"]);

    const id = created.task.id;
    // Another seller can't see, change or delete it.
    expect((await (await tasksRoute.GET(req("GET", "/api/tasks", b.cookie))).json()).data).toEqual([]);
    expect((await taskItemRoute.PATCH(req("PATCH", `/api/tasks/${id}`, b.cookie, { done: true }), params(id))).status).toBe(404);
    expect((await taskItemRoute.DELETE(req("DELETE", `/api/tasks/${id}`, b.cookie), params(id))).status).toBe(404);

    const done = await (await taskItemRoute.PATCH(req("PATCH", `/api/tasks/${id}`, a.cookie, { done: true, user: String(b.user._id) }), params(id))).json();
    expect(done.task.done).toBe(true);
    expect(done.task.doneAt).toBeTruthy();
    expect(String((await Task.findById(id).lean()).user)).toBe(String(a.user._id));
    expect((await (await tasksRoute.GET(req("GET", "/api/tasks", a.cookie))).json()).data.map((t) => t.title)).toEqual(["No date", "Restock mugs"]);

    expect((await taskItemRoute.DELETE(req("DELETE", `/api/tasks/${id}`, a.cookie), params(id))).status).toBe(200);
    expect(await Task.countDocuments({ user: a.user._id })).toBe(1);

    for (const call of [() => tasksRoute.GET(req("GET", "/api/tasks")), () => tasksRoute.POST(req("POST", "/api/tasks", null, { title: "x" }))]) {
      expect((await call()).status).toBe(401);
    }
  });
});

describe("bulk product actions", () => {
  async function products(ctx, n) {
    const ids = [];
    for (let i = 0; i < n; i += 1) {
      const result = await createProduct(ctx.user._id, { idempotencyKey: `bulk-key-${i}-${Math.random().toString(36).slice(2, 10)}`, title: `Mug ${i}`, status: "ACTIVE", variant: { price: "5" } });
      ids.push(String(result.product._id));
    }
    return ids;
  }

  it("changes status for each selected product and reports per product", async () => {
    const ctx = await seller();
    const ids = await products(ctx, 2);
    const res = await bulkRoute.POST(req("POST", "/api/products/bulk", ctx.cookie, { ids, action: "status", status: "draft" }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ success: true, succeeded: 2, failed: 0 });
    expect((await Product.find({ _id: { $in: ids } }).lean()).map((p) => p.status)).toEqual(["draft", "draft"]);
    expect((await Notification.findOne({ user: ctx.user._id, title: /of 2 products set to Draft/ }).lean())).toBeTruthy();
  });

  it("deletes only with confirmation, and never touches another seller's products", async () => {
    const a = await seller();
    const [mine] = await products(a, 1);
    const b = await seller();
    const [theirs] = await products(b, 1);
    shopify.current = fakeShopifyStore();

    expect((await bulkRoute.POST(req("POST", "/api/products/bulk", a.cookie, { ids: [mine], action: "delete" }))).status).toBe(400);
    const res = await bulkRoute.POST(req("POST", "/api/products/bulk", a.cookie, { ids: [theirs], action: "delete", confirm: true }));
    expect(res.status).toBe(422);
    expect((await res.json()).results).toEqual([{ id: theirs, ok: false, code: "not_found", message: "Product not found." }]);
    expect((await Product.findById(theirs).lean()).archivedAt).toBeFalsy();
  });

  it("validates the request", async () => {
    const { cookie } = await seller();
    const id = "0123456789abcdef01234567";
    const cases = [
      {},
      { ids: [], action: "status", status: "draft" },
      { ids: Array.from({ length: 51 }, (_, i) => i.toString(16).padStart(24, "0")), action: "status", status: "draft" },
      { ids: ["nope"], action: "status", status: "draft" },
      { ids: [id], action: "status", status: "unlisted" },
      { ids: [id], action: "publish" },
    ];
    for (const body of cases) expect((await bulkRoute.POST(req("POST", "/api/products/bulk", cookie, body))).status).toBe(400);
    expect((await bulkRoute.POST(req("POST", "/api/products/bulk", null, { ids: [id], action: "status", status: "draft" }))).status).toBe(401);
  });

  it("publishes to and unpublishes from sales channels, keeping the products' other channels", async () => {
    const ctx = await seller();
    await Shopifystore.updateOne({ _id: ctx.store._id }, { $set: { scope: "write_products,read_publications,write_publications" } });
    const ids = await products(ctx, 2);
    const ONLINE = "gid://shopify/Publication/11";
    const POS = "gid://shopify/Publication/12";
    const live = () => shopify.current.state.products.map((p) => [...(p.published_publication_ids || [])].sort());

    // One product is already on Point of Sale.
    shopify.current.state.products[0].published_publication_ids = [POS];

    const published = await (await bulkRoute.POST(req("POST", "/api/products/bulk", ctx.cookie, { ids, action: "publish", publicationIds: [ONLINE] }))).json();
    expect(published).toMatchObject({ success: true, succeeded: 2 });
    expect(live()).toEqual([[ONLINE, POS], [ONLINE]]);

    const unpublished = await (await bulkRoute.POST(req("POST", "/api/products/bulk", ctx.cookie, { ids, action: "unpublish", publicationIds: [ONLINE] }))).json();
    expect(unpublished).toMatchObject({ success: true, succeeded: 2 });
    expect(live()).toEqual([[POS], []]);
    expect(await Notification.findOne({ user: ctx.user._id, title: /2 of 2 products unpublished/ }).lean()).toBeTruthy();
  });

  it("refuses sales channels when the store hasn't granted the permissions, sending nothing", async () => {
    const ctx = await seller();
    const ids = await products(ctx, 1);
    const before = JSON.stringify(shopify.current.state.products.map((p) => p.published_publication_ids));
    const res = await bulkRoute.POST(req("POST", "/api/products/bulk", ctx.cookie, { ids, action: "publish", publicationIds: ["gid://shopify/Publication/11"] }));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.results[0]).toMatchObject({ ok: false, code: "missing_scope" });
    expect(JSON.stringify(shopify.current.state.products.map((p) => p.published_publication_ids))).toBe(before);
  });

  it("validates sales channel ids", async () => {
    const { cookie } = await seller();
    const id = "0123456789abcdef01234567";
    for (const publicationIds of [undefined, [], ["Online Store"], ["gid://shopify/Product/1"], Array.from({ length: 21 }, (_, i) => `gid://shopify/Publication/${i}`)]) {
      expect((await bulkRoute.POST(req("POST", "/api/products/bulk", cookie, { ids: [id], action: "publish", publicationIds }))).status).toBe(400);
    }
  });

  it("only Shopify product rows can be selected", () => {
    expect(isBulkSelectable({ local_id: "a", marketplace: "shopify" })).toBe(true);
    expect(isBulkSelectable({ local_id: "a" })).toBe(true);
    expect(isBulkSelectable({ local_id: "a", marketplace: "ebay" })).toBe(false);
    expect(isBulkSelectable({ local_id: "a", sample: true })).toBe(false);
    expect(isBulkSelectable({ marketplace: "shopify" })).toBe(false);
  });
});

describe("also list on Amazon", () => {
  it("copies a Shopify product into the Amazon listing form", () => {
    expect(
      amazonPrefillFromProduct({
        title: "Blue Mug",
        vendor: "Acme",
        description: "<p>Great <b>mug</b></p><ul><li>Holds 300ml</li></ul>",
        images: [{ url: "https://cdn.shopify.com/a.jpg" }, { url: "http://insecure/b.jpg" }],
        price: "12.50",
        sku: "MUG-B",
        barcode: "012345678905",
      }),
    ).toEqual({
      sku: "MUG-B",
      title: "Blue Mug",
      brand: "Acme",
      manufacturer: "Acme",
      description: "Great mug\nHolds 300ml",
      images: "https://cdn.shopify.com/a.jpg",
      price: "12.50",
      identifierType: "upc",
      identifierValue: "012345678905",
    });
    expect(amazonPrefillFromProduct({ title: "X", barcode: "4006381333931" })).toMatchObject({ identifierType: "ean", identifierValue: "4006381333931" });
    expect(amazonPrefillFromProduct({ title: "X", barcode: "ABC" })).not.toHaveProperty("identifierType");
    expect(amazonPrefillFromProduct(null)).toEqual({});
  });
});
