import fs from "node:fs";
import { createRequire } from "node:module";
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminAuditLog from "@/models/AdminAuditLog";
import AmazonAccount from "@/models/AmazonAccount";
import AmazonFinancialEvent from "@/models/AmazonFinancialEvent";
import AmazonInventory from "@/models/AmazonInventory";
import AmazonListing from "@/models/AmazonListing";
import AmazonOAuthState from "@/models/AmazonOAuthState";
import AmazonOrder from "@/models/AmazonOrder";
import AmazonSyncCheckpoint from "@/models/AmazonSyncCheckpoint";
import AmazonSyncJob from "@/models/AmazonSyncJob";
import CalendarEvent from "@/models/CalendarEvent";
import CronRun from "@/models/CronRun";
import EbayAccount from "@/models/EbayAccount";
import EbayDeletionNotification from "@/models/EbayDeletionNotification";
import EbayProduct from "@/models/EbayProduct";
import Expense from "@/models/Expense";
import Inventory from "@/models/Inventory";
import Notification from "@/models/Notification";
import Order from "@/models/Order";
import Product from "@/models/Product";
import RateLimit from "@/models/RateLimit";
import ShopifyStore from "@/models/ShopifyStore";
import SyncError from "@/models/SyncError";
import Task from "@/models/Task";
import DarazAccount from "@/models/DarazAccount";
import DarazProduct from "@/models/DarazProduct";
import DarazOrder from "@/models/DarazOrder";
import SyncLog from "@/models/SyncLog";
import User from "@/models/User";
import WebhookEvent from "@/models/WebhookEvent";
import { linkStore } from "@/lib/shopify/stores";
import { linkAmazonAccount } from "@/lib/amazon/accounts";
import { enqueueSync } from "@/lib/amazon/sync";
import { recordWebhookEvent } from "@/lib/webhooks/queue";
import { recordSyncError } from "@/lib/observability/syncErrors";
import { hashPassword } from "@/lib/auth/password";
import { generateToken } from "@/lib/jwt";
import { sessionStatus } from "@/lib/auth/sessionStatus";
import { deleteUserAccount, finishPendingDeletions, USER_OWNED_MODELS } from "@/lib/account/deleteUserAccount";
import { SOCIAL_REAUTH_WINDOW_MS } from "@/lib/account/reauth";
import { resetDatabase, sessionCookieFor } from "./helpers/db";

import * as userItemRoute from "@/app/api/admin/users/[id]/route";
import * as suspendRoute from "@/app/api/admin/users/[id]/suspend/route";
import * as unsuspendRoute from "@/app/api/admin/users/[id]/unsuspend/route";
import * as selfDeleteRoute from "@/app/api/account/delete/route";
import * as loginRoute from "@/app/api/auth/login/route";
import * as meRoute from "@/app/api/auth/me/route";

const ctx = vi.hoisted(() => ({ nextAuthSession: null }));
vi.mock("@/auth", () => ({ auth: async () => ctx.nextAuthSession }));

const { setAdminRole } = createRequire(import.meta.url)("../scripts/set-admin.js");

// Every model file, imported above. A new model file must be added here,
// so the "nothing left behind" scan and the ownership check cover it.
const ALL_MODELS = [
  AdminAuditLog, AmazonAccount, AmazonFinancialEvent, AmazonInventory, AmazonListing, AmazonOAuthState, AmazonOrder,
  AmazonSyncCheckpoint, AmazonSyncJob, CalendarEvent, CronRun, EbayAccount, EbayDeletionNotification, EbayProduct,
  Expense, Inventory, Notification, Order, Product, RateLimit, ShopifyStore, SyncError, Task, User, WebhookEvent,
  DarazAccount, DarazProduct, DarazOrder, SyncLog,
];

const BASE = "http://localhost:3000";
const IP = "198.51.100.23";
const PASSWORD = "Correct-horse-battery-1";
const req = (method, url, cookie, body) =>
  new NextRequest(`${BASE}${url}`, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": IP, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = (id) => ({ params: Promise.resolve({ id: String(id) }) });

let shopifyCalls;
let shopifyAnswer;

async function makeUser(prefix, { name = null, social = false } = {}) {
  const email = `${prefix}${Math.floor(Math.random() * 1e9)}@test.dev`;
  return User.create({ email, name: name || undefined, ...(social ? {} : { password: await hashPassword(PASSWORD) }) });
}

async function makeAdmin() {
  const user = await makeUser("admin");
  await setAdminRole(mongoose.connection.db, { email: user.email });
  return user;
}

// One record in every user-owned collection, tokens included.
async function seedEverything(user) {
  const u = user._id;
  const tag = String(u).slice(-6);
  const store = await linkStore({ userId: u, shop: `shop-${tag}.myshopify.com`, accessToken: `shpat_${tag}`, scope: "read_products" });
  await Product.create({ user: u, shopifyStore: store._id, shopifyProductId: `p${tag}`, title: `Mug ${tag}`, variants: [{ shopifyVariantId: "1", price: 10 }] });
  await Order.create({ user: u, shopifyStore: store._id, shopifyOrderId: `o${tag}`, totalPrice: 20 });
  await Inventory.create({ user: u, shopifyStore: store._id, inventoryItemId: `i${tag}` });
  await recordWebhookEvent({ webhookId: `wh-${tag}`, topic: "products/update", shop: store.shop, store, payload: { id: 1 } });
  await Expense.create({ user: u, shopifyStore: store._id, category: "advertising", amount: 5, currency: "USD", date: new Date() });
  const ebay = await EbayAccount.create({ user: u, environment: "sandbox", ebayUserId: `E${tag}`, username: `ebay_${tag}`, marketplaceId: "EBAY_US", status: "active", refreshTokenEnc: `ebay-rt-${tag}`, accessTokenEnc: `ebay-at-${tag}` });
  await EbayProduct.create({ user: u, ebayAccount: ebay._id, sku: `SKU-${tag}`, title: `Listing ${tag}` });
  const amazon = await linkAmazonAccount({ userId: u, environment: "sandbox", sellingPartnerId: `A1${tag.toUpperCase()}`, marketplaceIds: ["ATVPDKIKX0DER"], refreshToken: `Atzr|${tag}` });
  await AmazonListing.create({ user: u, amazonAccount: amazon._id, environment: "sandbox", marketplaceId: "ATVPDKIKX0DER", sku: `AMZ-${tag}`, itemName: "x", productType: "LUGGAGE", fulfillmentChannel: "DEFAULT", quantity: 1 });
  await AmazonInventory.create({ user: u, amazonAccount: amazon._id, environment: "sandbox", marketplaceId: "ATVPDKIKX0DER", sellerSku: `AMZ-${tag}` });
  await AmazonOrder.create({ user: u, amazonAccount: amazon._id, environment: "sandbox", orderId: `AO-${tag}` });
  await AmazonFinancialEvent.create({ user: u, amazonAccount: amazon._id, environment: "sandbox", kind: "transaction", eventId: `AF-${tag}` });
  await enqueueSync({ _id: amazon._id, user: u }, "manual");
  await AmazonSyncCheckpoint.create({ user: u, amazonAccount: amazon._id, resource: "orders" });
  await AmazonOAuthState.create({ stateHash: `h${tag}`, user: u, purpose: "consent", expiresAt: new Date(Date.now() + 600000) });
  await CalendarEvent.create({ user: u, title: "Event", date: "2026-12-01", endDate: "2026-12-01", time: "10:00", color: "blue" });
  await Notification.create({ user: u, type: "info", title: "Note", expiresAt: new Date(Date.now() + 86400000) });
  await Task.create({ user: u, title: "Restock mugs", dueDate: "2026-12-01" });
  const daraz = await DarazAccount.create({ user: u, sellerId: `S${tag}`, accessToken: "enc-a", refreshToken: "enc-r", isMock: false });
  await DarazProduct.create({ user: u, darazAccount: daraz._id, itemId: `9${tag.replace(/D/g, "1")}`, name: "Daraz item", skus: [{ sellerSku: "D-1", price: 10, quantity: 1 }] });
  await DarazOrder.create({ user: u, darazAccount: daraz._id, orderId: `8${tag.replace(/D/g, "1")}`, status: "pending", customerName: "Ali" });
  await SyncLog.create({ user: u, darazAccount: daraz._id, type: "orders", startedAt: new Date(), status: "success" });
  await recordSyncError({ marketplace: "shopify", user: u, connection: store._id, errorType: "network" });
  const expiresAt = new Date(Date.now() + 3600000);
  await RateLimit.create([
    { key: `login-email:${user.email}`, windowStart: new Date(), count: 1, expiresAt },
    { key: `login:${IP}:${user.email}`, windowStart: new Date(), count: 1, expiresAt },
    { key: `ebay-sync:${u}`, windowStart: new Date(), count: 1, expiresAt },
  ]);
  return { store, ebay, amazon };
}

// Every document in every collection, as JSON text.
async function everyDocument() {
  const out = [];
  for (const collection of await mongoose.connection.db.collections()) {
    for (const doc of await collection.find({}).toArray()) out.push({ collection: collection.collectionName, json: JSON.stringify(doc) });
  }
  return out;
}

// Nothing refers to the user any more, except audit entries, which may hold
// the id and never the email or name.
async function expectNothingLeftFor(user) {
  const id = String(user._id);
  const leftovers = (await everyDocument()).filter(({ json }) => json.includes(id) || json.includes(user.email) || (user.name && json.includes(user.name)));
  for (const { collection, json } of leftovers) {
    expect(collection, json).toBe("adminauditlogs");
    expect(json).not.toContain(user.email);
    if (user.name) expect(json).not.toContain(user.name);
  }
  expect(await User.exists({ _id: user._id })).toBeNull();
}

// Everything that belongs to a user (to prove another user is untouched).
const snapshotOf = async (user) =>
  JSON.stringify((await everyDocument()).filter(({ collection, json }) => collection !== "adminauditlogs" && json.includes(String(user._id))).map((d) => d.json).sort());

let admin;
let adminCookie;
let seller;
let sellerCookie;
let bystander;

beforeEach(async () => {
  await resetDatabase();
  ctx.nextAuthSession = null;
  shopifyCalls = [];
  shopifyAnswer = () => new Response("", { status: 200 });
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    const href = String(url);
    if (href.endsWith("/admin/api_permissions/current.json") && init?.method === "DELETE") {
      shopifyCalls.push({ href, token: init.headers["X-Shopify-Access-Token"] });
      return shopifyAnswer();
    }
    throw new Error(`unexpected outbound request: ${href}`);
  }));
  admin = await makeAdmin();
  adminCookie = sessionCookieFor(admin);
  seller = await makeUser("seller", { name: "Sam Seller" });
  sellerCookie = sessionCookieFor(seller);
  bystander = await makeUser("bystander");
  await seedEverything(bystander);
});
afterEach(() => vi.unstubAllGlobals());

describe("deleteUserAccount covers every model", () => {
  it("every model file is listed in this test", () => {
    const files = fs.readdirSync("models").filter((f) => f.endsWith(".js")).map((f) => f.replace(/\.js$/, "")).sort();
    const names = { Shopifystore: "ShopifyStore" };
    expect(ALL_MODELS.map((m) => names[m.modelName] || m.modelName).sort()).toEqual(files);
  });

  it("every model with a user field is deleted by the service", () => {
    const owned = new Set(USER_OWNED_MODELS.map((m) => m.modelName));
    const missing = ALL_MODELS.filter((m) => m.schema.path("user") && !["User", "AdminAuditLog"].includes(m.modelName) && !owned.has(m.modelName));
    expect(missing.map((m) => m.modelName)).toEqual([]);
  });
});

describe("admin delete", () => {
  const del = (id, body, cookie = adminCookie) => userItemRoute.DELETE(req("DELETE", `/api/admin/users/${id}`, cookie, body), params(id));

  it("answers 401 without a session and 403 to a seller, deleting nothing", async () => {
    expect((await del(seller._id, { email: seller.email, reason: "Fraud" }, null)).status).toBe(401);
    expect(await User.exists({ _id: seller._id })).not.toBeNull();
    const other = await makeUser("other");
    expect((await del(other._id, { email: other.email, reason: "Fraud" }, sellerCookie)).status).toBe(403);
    expect(await User.exists({ _id: other._id })).not.toBeNull();
  });

  it("refuses to delete yourself or another admin", async () => {
    expect((await del(admin._id, { email: admin.email, reason: "Testing" })).status).toBe(409);
    const other = await makeAdmin();
    const res = await del(other._id, { email: other.email, reason: "Testing" });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("cannot_delete_admin");
    expect(await User.exists({ _id: other._id })).not.toBeNull();
  });

  it("refuses a wrong or missing email, a bad reason, or a reason naming the user", async () => {
    await seedEverything(seller);
    const before = await snapshotOf(seller);
    const attempts = [
      [{ email: "someone-else@test.dev", reason: "Fraud" }, "email"],
      [{ reason: "Fraud" }, "email"],
      [{ email: seller.email }, "reason"],
      [{ email: seller.email, reason: "x" }, "reason"],
      [{ email: seller.email, reason: `Spam from ${seller.email}` }, "reason"],
      [{ email: seller.email, reason: "sam seller posted fake listings" }, "reason"],
    ];
    for (const [body, field] of attempts) {
      const res = await del(seller._id, body);
      expect(res.status).toBe(400);
      expect((await res.json()).field).toBe(field);
    }
    expect(await snapshotOf(seller)).toBe(before);
    expect(shopifyCalls).toEqual([]);
  });

  it.each(["active", "suspended"])("deletes an %s user completely and leaves other users untouched", async (state) => {
    const seeded = await seedEverything(seller);
    if (state === "suspended") {
      expect((await suspendRoute.POST(req("POST", `/api/admin/users/${seller._id}/suspend`, adminCookie, { reason: "Chargebacks" }), params(seller._id))).status).toBe(200);
    }
    const oldToken = generateToken(await User.findById(seller._id));
    const bystanderBefore = await snapshotOf(bystander);

    const res = await del(seller._id, { email: `  ${seller.email.toUpperCase()} `, reason: "Requested by support ticket 4411" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user).toEqual({ id: String(seller._id), status: "deleted", revoke: { shopify: "revoked", ebay: "not_supported", amazon: "not_supported" } });

    // Shopify access was revoked with the store's own token.
    expect(shopifyCalls).toEqual([{ href: `https://${seeded.store.shop}/admin/api_permissions/current.json`, token: `${"shpat_"}${String(seller._id).slice(-6)}` }]);
    await expectNothingLeftFor(seller);
    expect(await sessionStatus(oldToken)).toBe("invalid");
    expect((await meRoute.GET(req("GET", "/api/auth/me", sellerCookie))).status).toBe(401);
    expect(await snapshotOf(bystander)).toBe(bystanderBefore);

    const entry = await AdminAuditLog.findOne({ action: "user.delete" }).lean();
    expect(entry).toMatchObject({ actor: "admin", reason: "Requested by support ticket 4411", ip: IP, revoke: { shopify: "revoked", ebay: "not_supported", amazon: "not_supported" } });
    expect(String(entry.admin)).toBe(String(admin._id));
    expect(String(entry.target)).toBe(String(seller._id));
    expect(entry.at).toBeInstanceOf(Date);

    // Deleting again: the user is gone.
    expect((await del(seller._id, { email: seller.email, reason: "Again" })).status).toBe(404);
  });

  it("still deletes our copy when Shopify can't be reached, and records the failure type", async () => {
    await seedEverything(seller);
    shopifyAnswer = () => {
      throw Object.assign(new Error("connect timeout"), { code: "ETIMEDOUT" });
    };
    const res = await del(seller._id, { email: seller.email, reason: "Closing account" });
    expect(res.status).toBe(200);
    expect((await res.json()).user.revoke.shopify).toBe("failed:network");
    await expectNothingLeftFor(seller);
    expect((await AdminAuditLog.findOne({ action: "user.delete" }).lean()).revoke.shopify).toBe("failed:network");
  });
});

describe("suspend and unsuspend reasons", () => {
  it("refuse a reason containing the user's email or name", async () => {
    const suspend = (reason) => suspendRoute.POST(req("POST", `/api/admin/users/${seller._id}/suspend`, adminCookie, { reason }), params(seller._id));
    for (const reason of [`Contacted ${seller.email}`, "SAM SELLER is spamming"]) {
      const res = await suspend(reason);
      expect(res.status).toBe(400);
      expect((await res.json()).message).toMatch(/can't include the user's email address or name/);
    }
    expect((await suspend("Spam listings")).status).toBe(200);
    const unsuspend = await unsuspendRoute.POST(req("POST", `/api/admin/users/${seller._id}/unsuspend`, adminCookie, { reason: `ok ${seller.email}` }), params(seller._id));
    expect(unsuspend.status).toBe(400);
    expect(await AdminAuditLog.countDocuments({ reason: { $regex: "test.dev|sam seller", $options: "i" } })).toBe(0);
  });
});

describe("self-delete", () => {
  const selfDelete = (cookie, body) => selfDeleteRoute.POST(req("POST", "/api/account/delete", cookie, body));

  it("requires a session", async () => {
    expect((await selfDelete(undefined, { email: seller.email, password: PASSWORD })).status).toBe(401);
  });

  it("requires the email and the password, and deletes everything with them", async () => {
    await seedEverything(seller);
    const bystanderBefore = await snapshotOf(bystander);

    expect((await selfDelete(sellerCookie, { password: PASSWORD })).status).toBe(400);
    expect((await selfDelete(sellerCookie, { email: bystander.email, password: PASSWORD })).status).toBe(400);
    expect((await (await selfDelete(sellerCookie, { email: seller.email })).json()).code).toBe("password_required");
    const wrong = await selfDelete(sellerCookie, { email: seller.email, password: "Wrong-password-999" });
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).code).toBe("wrong_password");
    expect(await User.exists({ _id: seller._id })).not.toBeNull();

    const res = await selfDelete(sellerCookie, { email: seller.email, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, redirectTo: "/account-deleted" });
    expect(res.cookies.get("token").maxAge).toBe(0);
    expect(res.cookies.get("authjs.session-token").maxAge).toBe(0);

    await expectNothingLeftFor(seller);
    expect(await snapshotOf(bystander)).toBe(bystanderBefore);
    const entry = await AdminAuditLog.findOne({ action: "user.delete" }).lean();
    expect(entry).toMatchObject({ actor: "self", admin: null, ip: IP, revoke: { shopify: "revoked", ebay: "not_supported", amazon: "not_supported" } });
    expect(String(entry.target)).toBe(String(seller._id));
    expect(entry.reason).toBeUndefined();

    // Signing in afterwards fails.
    expect((await loginRoute.POST(req("POST", "/api/auth/login", null, { email: seller.email, password: PASSWORD }))).status).toBe(401);
  });

  it("only ever deletes the signed-in user's own account", async () => {
    const bystanderBefore = await snapshotOf(bystander);
    const res = await selfDelete(sellerCookie, { email: seller.email, password: PASSWORD, userId: String(bystander._id), id: String(bystander._id), user: String(bystander._id) });
    expect(res.status).toBe(200);
    expect(await User.exists({ _id: seller._id })).toBeNull();
    expect(await User.exists({ _id: bystander._id })).not.toBeNull();
    expect(await snapshotOf(bystander)).toBe(bystanderBefore);
  });

  it("Google/GitHub accounts need a fresh provider sign-in for the same verified email", async () => {
    const social = await makeUser("social", { social: true });
    const cookie = sessionCookieFor(social);
    const now = Date.now();
    const attempts = [
      null,
      { user: { email: social.email }, emailVerified: true, authAt: now - SOCIAL_REAUTH_WINDOW_MS - 1000 },
      { user: { email: social.email }, emailVerified: false, authAt: now },
      { user: { email: bystander.email }, emailVerified: true, authAt: now },
      { user: { email: social.email }, emailVerified: true },
    ];
    for (const session of attempts) {
      ctx.nextAuthSession = session;
      const res = await selfDelete(cookie, { email: social.email });
      expect(res.status).toBe(401);
      expect((await res.json()).code).toBe("reauth_required");
    }
    expect(await User.exists({ _id: social._id })).not.toBeNull();

    // Five refused attempts use up the rate limit (tested separately).
    await RateLimit.deleteMany({ key: `account-delete:${social._id}` });
    ctx.nextAuthSession = { user: { email: social.email.toUpperCase() }, emailVerified: true, authAt: now - 1000 };
    expect((await selfDelete(cookie, { email: social.email })).status).toBe(200);
    await expectNothingLeftFor(social);
  });

  it("admins must remove their admin role first", async () => {
    const res = await selfDelete(adminCookie, { email: admin.email, password: PASSWORD });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("admin_must_remove_role");
    expect(await User.exists({ _id: admin._id })).not.toBeNull();
  });

  it("is rate-limited", async () => {
    const statuses = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await selfDelete(sellerCookie, { email: seller.email, password: "Wrong-password-999" })).status);
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });
});

describe("retrying a deletion", () => {
  it("is idempotent", async () => {
    await seedEverything(seller);
    expect((await deleteUserAccount(seller._id)).status).toBe("deleted");
    expect(await deleteUserAccount(seller._id)).toEqual({ status: "already_deleted", revoke: null, deleted: {} });
    await expectNothingLeftFor(seller);
  });

  it("finishes a deletion that stopped part-way, and blocks the account meanwhile", async () => {
    await seedEverything(seller);
    const spy = vi.spyOn(Notification, "deleteMany").mockRejectedValueOnce(new Error("database blip"));
    await expect(deleteUserAccount(seller._id)).rejects.toThrow("database blip");
    spy.mockRestore();

    const stuck = await User.findById(seller._id).lean();
    expect(stuck.status).toBe("deleting");
    expect((await meRoute.GET(req("GET", "/api/auth/me", sellerCookie))).status).toBe(401);
    expect((await loginRoute.POST(req("POST", "/api/auth/login", null, { email: seller.email, password: PASSWORD }))).status).toBe(401);

    // The daily worker picks it up (here without waiting).
    expect(await finishPendingDeletions({ olderThanMs: -1000 })).toEqual({ pending: 1, finished: 1 });
    await expectNothingLeftFor(seller);
  });

  it("the daily worker leaves a deletion that is still running alone", async () => {
    await User.updateOne({ _id: seller._id }, { $set: { status: "deleting" } });
    expect(await finishPendingDeletions()).toEqual({ pending: 0, finished: 0 });
    expect(await User.exists({ _id: seller._id })).not.toBeNull();
  });
});
