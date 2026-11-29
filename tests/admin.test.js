import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import User from "@/models/User";
import AdminAuditLog from "@/models/AdminAuditLog";
import SyncError from "@/models/SyncError";
import Product from "@/models/Product";
import EbayAccount from "@/models/EbayAccount";
import AmazonOrder from "@/models/AmazonOrder";
import AmazonSyncJob from "@/models/AmazonSyncJob";
import WebhookEvent from "@/models/WebhookEvent";
import { linkStore } from "@/lib/shopify/stores";
import { linkAmazonAccount } from "@/lib/amazon/accounts";
import { hashPassword } from "@/lib/auth/password";
import { generateToken } from "@/lib/jwt";
import { safeNextPath } from "@/lib/auth/nextPath";
import { sessionStatus } from "@/lib/auth/sessionStatus";
import { syncStore } from "@/lib/shopify/syncStore";
import { enqueueSync, runJob } from "@/lib/amazon/sync";
import { processWebhookEvent, recordWebhookEvent } from "@/lib/webhooks/queue";
import { classifySyncError, recordSyncError } from "@/lib/observability/syncErrors";
import { completeSocialLogin } from "@/lib/auth/socialLogin";
import { migrateUserRoles } from "@/scripts/migrations/user-roles.mjs";
import { proxy } from "@/proxy";
import { resetDatabase, sessionCookieFor } from "./helpers/db";

import * as overviewRoute from "@/app/api/admin/overview/route";
import * as usersRoute from "@/app/api/admin/users/route";
import * as userItemRoute from "@/app/api/admin/users/[id]/route";
import * as suspendRoute from "@/app/api/admin/users/[id]/suspend/route";
import * as unsuspendRoute from "@/app/api/admin/users/[id]/unsuspend/route";
import * as healthRoute from "@/app/api/admin/health/route";
import * as auditRoute from "@/app/api/admin/audit/route";
import * as loginRoute from "@/app/api/auth/login/route";
import * as signupRoute from "@/app/api/auth/signup/route";
import * as meRoute from "@/app/api/auth/me/route";
import * as passwordRoute from "@/app/api/auth/password/route";
import * as resetPasswordRoute from "@/app/api/auth/reset-password/route";
import * as forgotPasswordRoute from "@/app/api/auth/forgot-password/route";
import * as logoutAllRoute from "@/app/api/auth/logout-all/route";

// Server Components read the session through next/headers; social login
// reads the NextAuth session. Both are stubbed per test.
const ctx = vi.hoisted(() => ({ token: null, nextAuthSession: null }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name) => (name === "token" && ctx.token ? { name, value: ctx.token } : undefined) }),
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
}));
vi.mock("@/auth", () => ({ auth: async () => ctx.nextAuthSession }));

import AdminOverviewPage from "@/app/(admin)/admin/page";
import AdminUsersPage from "@/app/(admin)/admin/users/page";
import AdminUserDetailPage from "@/app/(admin)/admin/users/[id]/page";
import AdminHealthPage from "@/app/(admin)/admin/health/page";
import AdminAuditPage from "@/app/(admin)/admin/audit/page";
import { Forbidden } from "@/components/admin/guard";

const { setAdminRole } = createRequire(import.meta.url)("../scripts/set-admin.js");

const BASE = "http://localhost:3000";
const IP = "198.51.100.7";
const req = (method, url, cookie, body) =>
  new NextRequest(`${BASE}${url}`, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": IP, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = (id) => ({ params: Promise.resolve({ id: String(id) }) });
const location = (res) => new URL(res.headers.get("location"));
const PASSWORD = "Correct-horse-battery-1";

async function makeAdmin(email = `admin${Math.random()}@test.dev`) {
  const user = await User.create({ email, password: await hashPassword(PASSWORD) });
  const result = await setAdminRole(mongoose.connection.db, { email });
  expect(result).toMatchObject({ ok: true, role: "admin" });
  return user;
}
async function makeSeller(email = `seller${Math.random()}@test.dev`) {
  return User.create({ email, password: await hashPassword(PASSWORD) });
}
const roleOf = async (user) => (await User.findById(user._id).select("role").lean()).role;

let admin;
let adminCookie;
let seller;
let sellerCookie;

beforeEach(async () => {
  await resetDatabase();
  ctx.token = null;
  ctx.nextAuthSession = null;
  vi.stubGlobal("fetch", vi.fn(async () => {
    throw new Error("no outbound requests in this test");
  }));
  admin = await makeAdmin();
  adminCookie = sessionCookieFor(admin);
  seller = await makeSeller();
  sellerCookie = sessionCookieFor(seller);
});
afterEach(() => vi.unstubAllGlobals());

// Every /api/admin route, with a valid request for each.
const adminCalls = (cookie, targetId) => ({
  "GET overview": () => overviewRoute.GET(req("GET", "/api/admin/overview", cookie)),
  "GET users": () => usersRoute.GET(req("GET", "/api/admin/users?q=test", cookie)),
  "GET users/[id]": () => userItemRoute.GET(req("GET", `/api/admin/users/${targetId}`, cookie), params(targetId)),
  "DELETE users/[id]": () =>
    userItemRoute.DELETE(req("DELETE", `/api/admin/users/${targetId}`, cookie, { email: "x@test.dev", reason: "Testing" }), params(targetId)),
  "POST users/[id]/suspend": () =>
    suspendRoute.POST(req("POST", `/api/admin/users/${targetId}/suspend`, cookie, { reason: "Spam listings" }), params(targetId)),
  "POST users/[id]/unsuspend": () =>
    unsuspendRoute.POST(req("POST", `/api/admin/users/${targetId}/unsuspend`, cookie, { reason: "Resolved" }), params(targetId)),
  "GET health": () => healthRoute.GET(req("GET", "/api/admin/health", cookie)),
  "GET audit": () => auditRoute.GET(req("GET", "/api/admin/audit", cookie)),
});

const ADMIN_PAGES = {
  "/admin": () => AdminOverviewPage(),
  "/admin/users": () => AdminUsersPage({ searchParams: Promise.resolve({}) }),
  "/admin/users/[id]": (id) => AdminUserDetailPage({ params: Promise.resolve({ id: String(id) }) }),
  "/admin/health": () => AdminHealthPage({ searchParams: Promise.resolve({}) }),
  "/admin/audit": () => AdminAuditPage({ searchParams: Promise.resolve({}) }),
};

function filesUnder(dir, name) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(full, name));
    else if (entry.name === name) out.push(full);
  }
  return out;
}

describe("access control", () => {
  it("covers every admin route and page that exists", () => {
    const routes = filesUnder("app/api/admin", "route.js").map((f) => path.relative("app/api/admin", path.dirname(f)).split(path.sep).join("/"));
    const covered = Object.keys(adminCalls("", "x")).map((k) => k.split(" ")[1]);
    expect([...new Set(covered)].sort()).toEqual(routes.sort());

    const pages = filesUnder("app/(admin)/admin", "page.jsx").map((f) =>
      `/admin/${path.relative("app/(admin)/admin", path.dirname(f)).split(path.sep).join("/")}`.replace(/\/$/, ""),
    );
    expect(Object.keys(ADMIN_PAGES).sort()).toEqual(pages.sort());
  });

  it("answers 401 without a session on every admin route", async () => {
    const statuses = {};
    for (const [name, call] of Object.entries(adminCalls(undefined, seller._id))) statuses[name] = (await call()).status;
    expect(Object.values(statuses).every((s) => s === 401)).toBe(true);
  });

  it("answers 403 to a seller on every admin route, and changes nothing", async () => {
    const statuses = {};
    for (const [name, call] of Object.entries(adminCalls(sellerCookie, admin._id))) statuses[name] = (await call()).status;
    expect(statuses).toEqual(Object.fromEntries(Object.keys(statuses).map((k) => [k, 403])));
    expect((await User.findById(admin._id).lean()).status).toBe("active");
    expect(await AdminAuditLog.countDocuments({ actor: "admin" })).toBe(0);
  });

  it("answers 401 to a suspended or signed-out-everywhere account, and 403 once the admin role is removed", async () => {
    const stale = adminCookie;
    await User.updateOne({ _id: admin._id }, { $inc: { sessionVersion: 1 } });
    expect((await overviewRoute.GET(req("GET", "/api/admin/overview", stale))).status).toBe(401);

    const fresh = sessionCookieFor(await User.findById(admin._id));
    expect((await overviewRoute.GET(req("GET", "/api/admin/overview", fresh))).status).toBe(200);
    await setAdminRole(mongoose.connection.db, { email: admin.email, remove: true });
    expect((await overviewRoute.GET(req("GET", "/api/admin/overview", fresh))).status).toBe(403);
  });

  it("admin routes succeed for an admin", async () => {
    const res = await overviewRoute.GET(req("GET", "/api/admin/overview", adminCookie));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("renders the 403 page to a seller on every admin page", async () => {
    ctx.token = generateToken(seller);
    for (const [name, render] of Object.entries(ADMIN_PAGES)) {
      const element = await render(admin._id);
      expect(element?.type, name).toBe(Forbidden);
    }
    expect(await AdminAuditLog.countDocuments({ action: "user.view" })).toBe(0);
  });

  it("sends a signed-out visitor from every admin page to Login", async () => {
    for (const [name, render] of Object.entries(ADMIN_PAGES)) {
      await expect(render(seller._id), name).rejects.toMatchObject({ digest: expect.stringContaining("/Login?next=%2Fadmin") });
    }
  });

  it("renders the admin pages for an admin", async () => {
    ctx.token = generateToken(admin);
    for (const [name, render] of Object.entries(ADMIN_PAGES)) {
      const element = await render(seller._id);
      expect(element?.type, name).not.toBe(Forbidden);
    }
  });

  it("the proxy sends signed-out visitors from /admin to Login and lets signed-in users through to the page check", async () => {
    const out = await proxy(new NextRequest(`${BASE}/admin/users?q=a`));
    expect(location(out).pathname).toBe("/Login");
    expect(location(out).searchParams.get("next")).toBe("/admin/users?q=a");
    const through = await proxy(new NextRequest(`${BASE}/admin`, { headers: { cookie: sellerCookie } }));
    expect(through.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("roles can't be set or changed through the app", () => {
  it("new accounts are sellers, and sign-up ignores a role in the body", async () => {
    const res = await signupRoute.POST(req("POST", "/api/auth/signup", null, { email: "new@test.dev", password: PASSWORD, role: "admin", status: "active" }));
    expect(res.status).toBe(201);
    expect(await roleOf(await User.findOne({ email: "new@test.dev" }))).toBe("seller");
  });

  it("social sign-up creates a seller", async () => {
    ctx.nextAuthSession = { user: { email: "social@test.dev", name: "S", role: "admin" }, emailVerified: true, role: "admin" };
    const res = await completeSocialLogin(req("GET", "/api/auth/google"), "google");
    expect(location(res).pathname).toBe("/dashboard");
    expect(await roleOf(await User.findOne({ email: "social@test.dev" }))).toBe("seller");
  });

  it("no account route changes the role, whatever the body says", async () => {
    const body = { role: "admin", name: "Still a seller", email: seller.email, password: PASSWORD, currentPassword: PASSWORD, newPassword: "Another-strong-pass-2", token: "x" };
    await meRoute.PATCH(req("PATCH", "/api/auth/me", sellerCookie, body));
    await passwordRoute.POST(req("POST", "/api/auth/password", sellerCookie, body));
    await resetPasswordRoute.POST(req("POST", "/api/auth/reset-password", null, body));
    await forgotPasswordRoute.POST(req("POST", "/api/auth/forgot-password", null, body));
    await loginRoute.POST(req("POST", "/api/auth/login", null, body));
    await logoutAllRoute.POST(req("POST", "/api/auth/logout-all", sellerCookie, body));
    expect(await roleOf(seller)).toBe("seller");
  });

  it("admin actions ignore a role in the body", async () => {
    await suspendRoute.POST(req("POST", `/api/admin/users/${seller._id}/suspend`, adminCookie, { reason: "Testing", role: "admin" }), params(seller._id));
    await unsuspendRoute.POST(req("POST", `/api/admin/users/${seller._id}/unsuspend`, adminCookie, { reason: "Testing", role: "admin" }), params(seller._id));
    expect(await roleOf(seller)).toBe("seller");
  });

  it("the model ignores role in updates and on saved documents", async () => {
    await User.updateOne({ _id: seller._id }, { $set: { role: "admin" } });
    await User.findOneAndUpdate({ _id: seller._id }, { role: "admin" });
    await User.updateMany({}, { $set: { role: "admin" } });
    const doc = await User.findById(seller._id).select("+role");
    doc.role = "admin";
    await doc.save();
    expect(await roleOf(seller)).toBe("seller");
    expect(await roleOf(admin)).toBe("admin");
  });

  it("the profile reports isAdmin but never the stored role field", async () => {
    const mine = await (await meRoute.GET(req("GET", "/api/auth/me", sellerCookie))).json();
    expect(mine.user.isAdmin).toBe(false);
    expect(mine.user).not.toHaveProperty("role");
    const theirs = await (await meRoute.GET(req("GET", "/api/auth/me", adminCookie))).json();
    expect(theirs.user.isAdmin).toBe(true);
  });
});

describe("scripts/set-admin.js and the roles migration", () => {
  it("grants and removes admin, with an audit entry each time", async () => {
    const db = mongoose.connection.db;
    expect(await setAdminRole(db, { email: seller.email.toUpperCase() })).toMatchObject({ ok: true, changed: true, role: "admin" });
    expect(await setAdminRole(db, { email: seller.email })).toMatchObject({ ok: true, changed: false });
    expect(await roleOf(seller)).toBe("admin");
    expect(await setAdminRole(db, { email: seller.email, remove: true })).toMatchObject({ ok: true, changed: true, role: "seller" });
    expect(await roleOf(seller)).toBe("seller");
    const entries = await AdminAuditLog.find({ target: seller._id }).sort({ at: 1 }).lean();
    expect(entries.map((e) => [e.actor, e.action])).toEqual([
      ["cli", "role.grant"],
      ["cli", "role.revoke"],
    ]);
  });

  it("refuses unknown and invalid emails, and suspended accounts", async () => {
    const db = mongoose.connection.db;
    expect(await setAdminRole(db, { email: "nobody@test.dev" })).toMatchObject({ ok: false, code: "not_found" });
    expect(await setAdminRole(db, { email: "not an email" })).toMatchObject({ ok: false, code: "invalid_email" });
    await User.updateOne({ _id: seller._id }, { $set: { status: "suspended" } });
    expect(await setAdminRole(db, { email: seller.email })).toMatchObject({ ok: false, code: "suspended" });
  });

  it("the migration reports in a dry run and sets missing roles and statuses with --apply, never touching admins", async () => {
    const users = mongoose.connection.db.collection("users");
    await users.insertMany([{ email: "old1@test.dev" }, { email: "old2@test.dev", status: "active" }]);
    const dry = await migrateUserRoles(mongoose.connection.db);
    expect(dry).toMatchObject({ missingRole: 2, missingStatus: 1, admins: 1, rolesSet: 0, statusesSet: 0 });
    expect(await users.countDocuments({ role: { $exists: false } })).toBe(2);

    const applied = await migrateUserRoles(mongoose.connection.db, { apply: true });
    expect(applied).toMatchObject({ rolesSet: 2, statusesSet: 1 });
    expect(await users.countDocuments({ role: { $exists: false } })).toBe(0);
    expect(await roleOf(admin)).toBe("admin");
    expect((await migrateUserRoles(mongoose.connection.db, { apply: true })).rolesSet).toBe(0);
  });
});

describe("admin responses contain no secrets or seller business data", () => {
  const PLANTED = [
    "shpat_LEAK_TOKEN",
    "leakyshop123.myshopify.com",
    "LEAK-PRODUCT-TITLE",
    "leak_ebay_user",
    "LEAK-EBAY-ENC",
    "A1LEAKSELLER",
    "Atzr|LEAK",
    "LEAK-ORDER-ID",
    "LEAKRESETHASH",
  ];
  const FORBIDDEN_KEYS = /"(password|passwordResetHash|passwordResetExpires|sessionVersion|accessToken|accessTokenEnc|refreshTokenEnc|refreshToken|shop|username|ebayUserId|sellingPartnerId|scopes|payload|lastError|lastSyncError|title|price|sku)":/;

  it("for every admin read", async () => {
    const store = await linkStore({ userId: seller._id, shop: "leakyshop123.myshopify.com", accessToken: "shpat_LEAK_TOKEN", scope: "read_products" });
    await Product.create({ user: seller._id, shopifyStore: store._id, shopifyProductId: "1", title: "LEAK-PRODUCT-TITLE", variants: [{ shopifyVariantId: "1", price: 99 }] });
    await EbayAccount.create({ user: seller._id, environment: "sandbox", ebayUserId: "LEAKID", username: "leak_ebay_user", marketplaceId: "EBAY_US", status: "active", refreshTokenEnc: "LEAK-EBAY-ENC", lastSyncError: "LEAK-PRODUCT-TITLE failed" });
    const amazon = await linkAmazonAccount({ userId: seller._id, environment: "sandbox", sellingPartnerId: "A1LEAKSELLER", marketplaceIds: ["ATVPDKIKX0DER"], refreshToken: "Atzr|LEAK" });
    await AmazonOrder.create({ user: seller._id, amazonAccount: amazon._id, environment: "sandbox", orderId: "LEAK-ORDER-ID" });
    await User.updateOne({ _id: seller._id }, { $set: { passwordResetHash: "LEAKRESETHASH", passwordResetExpires: new Date() } });
    await recordSyncError({ marketplace: "shopify", user: seller._id, connection: store._id, error: { response: { status: 401 }, message: "LEAK-PRODUCT-TITLE" } });

    const bodies = [];
    for (const call of [
      () => overviewRoute.GET(req("GET", "/api/admin/overview", adminCookie)),
      () => usersRoute.GET(req("GET", `/api/admin/users?q=${encodeURIComponent(seller.email)}`, adminCookie)),
      () => userItemRoute.GET(req("GET", `/api/admin/users/${seller._id}`, adminCookie), params(seller._id)),
      () => healthRoute.GET(req("GET", "/api/admin/health", adminCookie)),
      () => auditRoute.GET(req("GET", "/api/admin/audit", adminCookie)),
    ]) {
      const res = await call();
      expect(res.status).toBe(200);
      bodies.push(await res.text());
    }
    const all = bodies.join("\n");
    for (const value of PLANTED) expect(all).not.toContain(value);
    expect(all).not.toMatch(FORBIDDEN_KEYS);
    expect(all).not.toMatch(/\$2[aby]\$/); // bcrypt hash

    // The metadata that should be there is.
    const detail = JSON.parse(bodies[2]).user;
    expect(detail.connections.map((c) => c.marketplace).sort()).toEqual(["amazon", "ebay", "shopify"]);
    expect(detail.connections.find((c) => c.marketplace === "shopify").recentErrors).toEqual([
      expect.objectContaining({ errorType: "auth_expired", kind: "sync" }),
    ]);
    expect(JSON.parse(bodies[1]).users[0].marketplaces).toEqual(["amazon", "ebay", "shopify"]);
  });

  it("the admin code never imports business-data models", () => {
    const ALLOWED = new Set(["User", "ShopifyStore", "EbayAccount", "AmazonAccount", "SyncError", "AdminAuditLog"]);
    const files = ["lib/admin", "app/api/admin", "app/(admin)", "components/admin"].flatMap(function walk(dir) {
      return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
    });
    expect(files.length).toBeGreaterThan(10);
    const imported = new Set();
    for (const file of files) {
      for (const [, model] of fs.readFileSync(file, "utf8").matchAll(/from "@\/models\/(\w+)"/g)) imported.add(model);
    }
    expect([...imported].filter((m) => !ALLOWED.has(m))).toEqual([]);
  });
});

describe("suspending a user", () => {
  const suspend = (id, body = { reason: "Fraudulent listings" }, cookie = adminCookie) =>
    suspendRoute.POST(req("POST", `/api/admin/users/${id}/suspend`, cookie, body), params(id));
  const unsuspend = (id, body = { reason: "Appeal accepted" }) =>
    unsuspendRoute.POST(req("POST", `/api/admin/users/${id}/unsuspend`, adminCookie, body), params(id));
  const login = (email, next) => loginRoute.POST(req("POST", "/api/auth/login", null, { email, password: PASSWORD, next }));

  it("ends their sessions, blocks sign-in, and unsuspending restores access", async () => {
    expect((await login(seller.email)).status).toBe(200);
    const res = await suspend(seller._id);
    expect(res.status).toBe(200);
    expect((await res.json()).user).toEqual({ id: String(seller._id), status: "suspended" });

    expect((await meRoute.GET(req("GET", "/api/auth/me", sellerCookie))).status).toBe(401);
    expect(await sessionStatus(generateToken(await User.findById(seller._id)))).toBe("invalid");
    const page = await proxy(new NextRequest(`${BASE}/dashboard`, { headers: { cookie: sellerCookie } }));
    expect(location(page).pathname).toBe("/Login");

    const refused = await login(seller.email);
    expect(refused.status).toBe(403);
    expect((await refused.json()).code).toBe("account_suspended");
    // A wrong password still gets the generic answer.
    expect((await loginRoute.POST(req("POST", "/api/auth/login", null, { email: seller.email, password: "Wrong-password-123" }))).status).toBe(401);

    ctx.nextAuthSession = { user: { email: seller.email }, emailVerified: true };
    const social = await completeSocialLogin(req("GET", "/api/auth/google"), "google");
    expect(location(social).searchParams.get("error")).toBe("account_suspended");
    expect(social.cookies.get("token")).toBeUndefined();

    expect((await unsuspend(seller._id)).status).toBe(200);
    const back = await User.findById(seller._id).select("status suspendedAt suspendedReason").lean();
    expect(back.status).toBe("active");
    expect(back.suspendedAt).toBeUndefined();
    expect((await login(seller.email)).status).toBe(200);
  });

  it("stops their Shopify, Amazon and webhook syncs", async () => {
    const store = await linkStore({ userId: seller._id, shop: "suspended-shop.myshopify.com", accessToken: "t", scope: "read_products" });
    const amazon = await linkAmazonAccount({ userId: seller._id, environment: "sandbox", sellingPartnerId: "A1SUSP", marketplaceIds: ["ATVPDKIKX0DER"], refreshToken: "Atzr|s" });
    const { event } = await recordWebhookEvent({ webhookId: "wh-1", topic: "products/update", shop: store.shop, store, payload: { id: 1 } });
    const { job } = await enqueueSync({ _id: amazon._id, user: seller._id }, "manual");

    await suspend(seller._id);

    expect(await syncStore(store._id, seller._id)).toEqual({ status: "suspended" });
    expect(await processWebhookEvent(event._id)).toEqual({ status: "dropped" });
    expect(await WebhookEvent.countDocuments({ _id: event._id })).toBe(0);
    expect(await runJob(job._id)).toEqual({ ran: false, reason: "account_suspended" });
    expect((await AmazonSyncJob.findById(job._id).lean()).status).toBe("cancelled");
    // None of it reached a marketplace.
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses admins, yourself, missing users and repeated suspends", async () => {
    const other = await makeAdmin();
    expect((await suspend(other._id)).status).toBe(409);
    expect((await suspend(admin._id)).status).toBe(409);
    expect((await suspend(new mongoose.Types.ObjectId())).status).toBe(404);
    expect((await suspend(seller._id)).status).toBe(200);
    expect((await suspend(seller._id)).status).toBe(409);
    expect((await unsuspend(admin._id)).status).toBe(409);
    expect((await User.findById(other._id).lean()).status).toBe("active");
  });

  it("validates input", async () => {
    expect((await suspend(seller._id, {})).status).toBe(400);
    expect((await suspend(seller._id, { reason: "  x " })).status).toBe(400);
    expect((await suspend(seller._id, { reason: "x".repeat(501) })).status).toBe(400);
    expect((await suspend(seller._id, { reason: ["array"] })).status).toBe(400);
    expect((await suspend("not-an-id")).status).toBe(400);
    expect((await userItemRoute.GET(req("GET", "/api/admin/users/123", adminCookie), params("123"))).status).toBe(400);
    expect((await usersRoute.GET(req("GET", `/api/admin/users?q=${"a".repeat(101)}`, adminCookie))).status).toBe(400);
    expect((await usersRoute.GET(req("GET", "/api/admin/users?page=0", adminCookie))).status).toBe(400);
    expect((await usersRoute.GET(req("GET", "/api/admin/users?limit=1000", adminCookie))).status).toBe(400);
    expect((await usersRoute.GET(req("GET", "/api/admin/users?q=.*", adminCookie))).status).toBe(200);
    expect((await User.findById(seller._id).lean()).status).toBe("active");
  });

  it("rate-limits admin writes", async () => {
    const statuses = [];
    for (let i = 0; i < 21; i += 1) statuses.push((await suspend(seller._id, { reason: "" })).status);
    expect(statuses.slice(0, 20).every((s) => s === 400)).toBe(true);
    expect(statuses[20]).toBe(429);
  });
});

describe("audit log", () => {
  it("records every admin action and user-detail view with admin, target, reason, time and IP", async () => {
    await userItemRoute.GET(req("GET", `/api/admin/users/${seller._id}`, adminCookie), params(seller._id));
    await suspendRoute.POST(req("POST", `/api/admin/users/${seller._id}/suspend`, adminCookie, { reason: "Chargebacks" }), params(seller._id));
    await unsuspendRoute.POST(req("POST", `/api/admin/users/${seller._id}/unsuspend`, adminCookie, { reason: "Cleared" }), params(seller._id));
    ctx.token = generateToken(admin);
    await AdminUserDetailPage({ params: Promise.resolve({ id: String(seller._id) }) });

    const entries = await AdminAuditLog.find({ actor: "admin" }).sort({ at: 1, _id: 1 }).lean();
    expect(entries.map((e) => [e.action, e.reason || null, e.ip])).toEqual([
      ["user.view", null, IP],
      ["user.suspend", "Chargebacks", IP],
      ["user.unsuspend", "Cleared", IP],
      ["user.view", null, "203.0.113.9"],
    ]);
    for (const e of entries) {
      expect(String(e.admin)).toBe(String(admin._id));
      expect(String(e.target)).toBe(String(seller._id));
      expect(e.at).toBeInstanceOf(Date);
    }

    const listed = await (await auditRoute.GET(req("GET", "/api/admin/audit", adminCookie))).json();
    expect(listed.entries[0]).toMatchObject({ action: "user.view", admin: { email: admin.email }, targetUserId: String(seller._id) });
  });

  it("failed requests write nothing", async () => {
    await suspendRoute.POST(req("POST", `/api/admin/users/${seller._id}/suspend`, adminCookie, { reason: "" }), params(seller._id));
    await userItemRoute.GET(req("GET", `/api/admin/users/${seller._id}`, sellerCookie), params(seller._id));
    expect(await AdminAuditLog.countDocuments({ actor: "admin" })).toBe(0);
  });

  it("is append-only", async () => {
    const entry = await AdminAuditLog.create({ admin: admin._id, actor: "admin", action: "user.view", target: seller._id });
    await expect(AdminAuditLog.updateOne({ _id: entry._id }, { $set: { reason: "x" } })).rejects.toThrow(/append-only/);
    await expect(AdminAuditLog.findOneAndUpdate({ _id: entry._id }, { reason: "x" })).rejects.toThrow(/append-only/);
    await expect(AdminAuditLog.deleteOne({ _id: entry._id })).rejects.toThrow(/append-only/);
    await expect(AdminAuditLog.deleteMany({})).rejects.toThrow(/append-only/);
    await expect(AdminAuditLog.replaceOne({ _id: entry._id }, { actor: "cli" })).rejects.toThrow(/append-only/);
    entry.reason = "changed";
    await expect(entry.save()).rejects.toThrow(/append-only/);
    await expect(entry.deleteOne()).rejects.toThrow(/append-only/);
    await expect(AdminAuditLog.bulkWrite([{ deleteOne: { filter: { _id: entry._id } } }])).rejects.toThrow(/append-only/);
    expect(await AdminAuditLog.countDocuments({ _id: entry._id, reason: { $exists: false } })).toBe(1);
  });
});

describe("login redirect by role", () => {
  const login = async (email, next) => (await loginRoute.POST(req("POST", "/api/auth/login", null, { email, password: PASSWORD, next }))).json();

  it("sends admins to /admin and sellers to /dashboard", async () => {
    expect((await login(admin.email)).redirectTo).toBe("/admin");
    expect((await login(seller.email)).redirectTo).toBe("/dashboard");
  });

  it("honours a requested page only if the role may open it", async () => {
    expect((await login(admin.email, "/admin/users?q=x")).redirectTo).toBe("/admin/users?q=x");
    expect((await login(admin.email, "/dashboard/calendar")).redirectTo).toBe("/dashboard/calendar");
    expect((await login(admin.email, "https://evil.example/admin")).redirectTo).toBe("/admin");
    expect((await login(seller.email, "/admin")).redirectTo).toBe("/dashboard");
    expect((await login(seller.email, "/admin/users")).redirectTo).toBe("/dashboard");
    expect((await login(seller.email, "/dashboard/user")).redirectTo).toBe("/dashboard/user");
  });

  it("records the last login", async () => {
    await login(seller.email);
    expect((await User.findById(seller._id).lean()).lastLoginAt).toBeInstanceOf(Date);
  });

  it("social login and the Login page skip use the same rule", async () => {
    ctx.nextAuthSession = { user: { email: admin.email }, emailVerified: true };
    expect(location(await completeSocialLogin(req("GET", "/api/auth/google"), "google")).pathname).toBe("/admin");
    for (const [cookie, home] of [[adminCookie, "/admin"], [sellerCookie, "/dashboard"]]) {
      const res = await proxy(new NextRequest(`${BASE}/Login`, { headers: { cookie } }));
      expect(location(res).pathname).toBe(home);
    }
  });

  it("safeNextPath keeps admin paths only for admins", () => {
    expect(safeNextPath("/admin", "admin")).toBe("/admin");
    expect(safeNextPath("/administrator", "admin")).toBe("/admin");
    expect(safeNextPath("/admin//evil.example", "admin")).toBe("/admin");
    expect(safeNextPath("/admin", "seller")).toBe("/dashboard");
    expect(safeNextPath("/admin")).toBe("/dashboard");
  });
});

describe("old /Panel links", () => {
  const redirectOf = async (url) => {
    const res = await proxy(new NextRequest(`${BASE}${url}`));
    expect(res.status).toBe(308);
    const loc = location(res);
    return `${loc.pathname}${loc.search}`;
  };

  it("redirect permanently to the new lowercase paths, keeping the query", async () => {
    expect(await redirectOf("/Panel")).toBe("/dashboard");
    expect(await redirectOf("/Panel/Dashboard")).toBe("/dashboard");
    expect(await redirectOf("/Panel/Ecommerce/Product?q=mug")).toBe("/dashboard/ecommerce/product?q=mug");
    expect(await redirectOf("/Panel/Ecommerce/Listing/CreateListing?marketplace=ebay")).toBe("/dashboard/ecommerce/listing/create-listing?marketplace=ebay");
    expect(await redirectOf("/Panel/Ecommerce/AmazonSandbox")).toBe("/dashboard/ecommerce/amazon-sandbox");
    expect(await redirectOf("/Panel/Ecommerce/Integration?shopify=connected")).toBe("/dashboard/ecommerce/integration?shopify=connected");
    expect(await redirectOf("/Panel/Ecommerce/Product/abc123/edit")).toBe("/dashboard/ecommerce/product/abc123/edit");
    expect(await redirectOf("/Panel/Ecommerce/Product/ebay/abc123/edit")).toBe("/dashboard/ecommerce/product/ebay/abc123/edit");
    expect(await redirectOf("/Panel/Analysis/Reports/")).toBe("/dashboard/analysis/reports");
    expect(await redirectOf("/Panel/Unknown/Page")).toBe("/dashboard");
  });
});

describe("overview and sync error records", () => {
  it("counts users, signups, suspensions, connections and 24-hour failures", async () => {
    await User.collection.updateOne({ _id: admin._id }, { $set: { createdAt: new Date(Date.now() - 40 * 86400000) } });
    await User.collection.updateOne({ _id: seller._id }, { $set: { createdAt: new Date(Date.now() - 10 * 86400000) } });
    const fresh = await makeSeller();
    await User.updateOne({ _id: fresh._id }, { $set: { status: "suspended" } });
    const store = await linkStore({ userId: seller._id, shop: "count-shop.myshopify.com", accessToken: "t", scope: "read_products" });
    await recordSyncError({ marketplace: "shopify", user: seller._id, connection: store._id, error: { code: "ECONNRESET" } });
    await recordSyncError({ marketplace: "shopify", kind: "webhook", user: seller._id, connection: store._id, error: new Error("x") });
    await SyncError.create({ marketplace: "ebay", kind: "sync", user: seller._id, errorType: "unknown", occurredAt: new Date(Date.now() - 2 * 86400000), expiresAt: new Date(Date.now() + 86400000) });

    const { overview } = await (await overviewRoute.GET(req("GET", "/api/admin/overview", adminCookie))).json();
    expect(overview).toEqual({
      totalUsers: 3,
      signups: { last7Days: 1, last30Days: 2 },
      suspendedUsers: 1,
      connectedStores: { shopify: 1, ebay: 0, amazon: 0 },
      last24Hours: { failedSyncs: 1, failedWebhooks: 1 },
    });
  });

  it("classifies errors by status and code only", () => {
    expect(classifySyncError({ response: { status: 401 } })).toBe("auth_expired");
    expect(classifySyncError({ status: 403 })).toBe("permission_denied");
    expect(classifySyncError({ response: { status: 429 } })).toBe("rate_limited");
    expect(classifySyncError({ status: 422 })).toBe("validation");
    expect(classifySyncError({ response: { status: 503 } })).toBe("network");
    expect(classifySyncError({ code: "ETIMEDOUT" })).toBe("network");
    expect(classifySyncError("reconnect_required")).toBe("auth_expired");
    expect(classifySyncError("QuotaExceeded")).toBe("rate_limited");
    expect(classifySyncError({ message: "auth expired 401" })).toBe("unknown");
  });
});
