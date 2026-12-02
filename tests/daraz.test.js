import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DarazAccount from "@/models/DarazAccount";
import DarazProduct from "@/models/DarazProduct";
import DarazOrder from "@/models/DarazOrder";
import SyncLog from "@/models/SyncLog";
import { signRequest, verifyWebhookSignature } from "@/lib/daraz/sign";
import { escapeXml, toXml } from "@/lib/daraz/xml";
import { darazRequest, DarazApiError } from "@/lib/daraz/client";
import { getValidAccessToken, saveTokens, DarazReconnectRequiredError } from "@/lib/daraz/tokens";
import { money, darazDate, mapOrder, mapProduct } from "@/lib/daraz/mappers";
import { syncAccount, syncAllAccounts } from "@/lib/daraz/sync";
import { decryptSecret, encryptSecret } from "@/lib/security/secrets";
import productsGet from "@/lib/daraz/mock/products-get.json";
import ordersGet from "@/lib/daraz/mock/orders-get.json";
import orderItemsGet from "@/lib/daraz/mock/order-items-get.json";
import { createUser, resetDatabase, sessionCookieFor } from "./helpers/db";

// next/headers cookies() for the OAuth routes.
const jar = vi.hoisted(() => ({ values: new Map(), sets: [], deletes: [] }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name) => (jar.values.has(name) ? { name, value: jar.values.get(name) } : undefined),
    set: (name, value, options) => {
      jar.values.set(name, value);
      jar.sets.push({ name, value, options });
    },
    delete: (arg) => {
      const name = typeof arg === "string" ? arg : arg.name;
      jar.values.delete(name);
      jar.deletes.push(name);
    },
  }),
}));

const connect = await import("@/app/api/daraz/connect/route");
const callback = await import("@/app/api/daraz/callback/route");
const disconnectRoute = await import("@/app/api/daraz/disconnect/route");
const statusRoute = await import("@/app/api/daraz/status/route");
const sellerRoute = await import("@/app/api/daraz/seller/route");
const productsRoute = await import("@/app/api/daraz/products/route");
const productRoute = await import("@/app/api/daraz/products/[itemId]/route");
const priceStockRoute = await import("@/app/api/daraz/products/[itemId]/price-stock/route");
const ordersRoute = await import("@/app/api/daraz/orders/route");
const orderRoute = await import("@/app/api/daraz/orders/[orderId]/route");
const packRoute = await import("@/app/api/daraz/orders/[orderId]/pack/route");
const rtsRoute = await import("@/app/api/daraz/orders/[orderId]/rts/route");
const cancelRoute = await import("@/app/api/daraz/orders/[orderId]/cancel/route");
const syncRoute = await import("@/app/api/daraz/sync/route");
const webhookRoute = await import("@/app/api/daraz/webhook/route");
const cronRoute = await import("@/app/api/cron/daraz-sync/route");

const BASE = "http://localhost:3000";
const req = (method, path, cookie, body, headers = {}) =>
  new NextRequest(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
const p = (params) => ({ params: Promise.resolve(params) });
const location = (res) => new URL(res.headers.get("location"));
const LIVE_ENV = {
  DARAZ_APP_KEY: "506662",
  DARAZ_APP_SECRET: "test-daraz-secret",
  DARAZ_API_BASE: "https://api.daraz.test/rest",
  DARAZ_AUTH_URL: "https://api.daraz.test/oauth/authorize",
  DARAZ_REDIRECT_URI: "https://smartsell.test/api/daraz/callback",
};

// A fake Daraz API: routes by path, records calls, checks every signature.
function fakeDaraz(handlers) {
  const calls = [];
  const fetchFn = vi.fn(async (url, init = {}) => {
    const u = new URL(String(url));
    const params = init.method === "POST" ? Object.fromEntries(new URLSearchParams(init.body)) : Object.fromEntries(u.searchParams);
    const path = u.pathname.replace(/^\/rest/, "");
    const { sign, ...rest } = params;
    expect(sign).toBe(signRequest(path, rest, LIVE_ENV.DARAZ_APP_SECRET));
    calls.push({ path, method: init.method, params });
    const handler = handlers[path];
    if (!handler) return Response.json({ code: "InvalidApiPath", message: `No fake for ${path}`, request_id: "r-404" });
    const out = await handler(params, calls);
    return out instanceof Response ? out : Response.json({ code: "0", request_id: `r-${calls.length}`, ...out });
  });
  return { fetchFn, calls };
}

let user;
let cookie;

beforeEach(async () => {
  await resetDatabase();
  await Promise.all([DarazAccount.init(), DarazProduct.init(), DarazOrder.init()]);
  for (const k of Object.keys(LIVE_ENV)) delete process.env[k];
  process.env.DARAZ_MODE = "mock";
  process.env.CRON_SECRET = "cron-secret";
  jar.values.clear();
  jar.sets.length = 0;
  jar.deletes.length = 0;
  user = await createUser();
  cookie = sessionCookieFor(user);
});
afterEach(() => vi.unstubAllGlobals());

const goLive = () => {
  Object.assign(process.env, LIVE_ENV);
  process.env.DARAZ_MODE = "live";
};

// ── Phase 1 ─────────────────────────────────────────────────────────────
describe("signing and XML", () => {
  it("sorts parameters, skips empty ones, and signs path + key/value pairs", () => {
    const params = { timestamp: "1700000000000", app_key: "506662", sign_method: "sha256", limit: "100", empty: "", access_token: "tok" };
    const expected = crypto
      .createHmac("sha256", "secret")
      .update("/products/getaccess_tokentokapp_key506662limit100sign_methodsha256timestamp1700000000000")
      .digest("hex")
      .toUpperCase();
    expect(signRequest("/products/get", params, "secret")).toBe(expected);
    expect(signRequest("/products/get", { ...params, sign: "OLD" }, "secret")).toBe(expected);
  });

  it("verifies webhook signatures in constant time", () => {
    const body = '{"message_type":0}';
    const good = crypto.createHmac("sha256", "secret").update("506662" + body).digest("hex");
    expect(verifyWebhookSignature(body, good, { appKey: "506662", appSecret: "secret" })).toBe(true);
    expect(verifyWebhookSignature(body, good.toUpperCase(), { appKey: "506662", appSecret: "secret" })).toBe(true);
    expect(verifyWebhookSignature(body + " ", good, { appKey: "506662", appSecret: "secret" })).toBe(false);
    expect(verifyWebhookSignature(body, "short", { appKey: "506662", appSecret: "secret" })).toBe(false);
  });

  it("builds escaped XML payloads", () => {
    expect(escapeXml(`a & b < c > "d" 'e'`)).toBe("a &amp; b &lt; c &gt; &quot;d&quot; &apos;e&apos;");
    expect(toXml({ Request: { Product: { Attributes: { name: "Mug & Cup", brand: "" }, Images: { Image: ["x", "y"] } } } })).toBe(
      "<Request><Product><Attributes><name>Mug &amp; Cup</name></Attributes><Images><Image>x</Image><Image>y</Image></Images></Product></Request>",
    );
    expect(() => toXml({ "bad tag": 1 })).toThrow(/Invalid XML tag/);
  });
});

describe("client", () => {
  beforeEach(goLive);

  it("signs GET and POST requests and returns the body", async () => {
    const fake = fakeDaraz({ "/seller/get": () => ({ data: { name: "Shop" } }), "/product/create": () => ({ data: { item_id: 1 } }) });
    vi.stubGlobal("fetch", fake.fetchFn);
    expect((await darazRequest("/seller/get", { accessToken: "tok" })).data.name).toBe("Shop");
    expect(fake.calls[0]).toMatchObject({ method: "GET", params: { app_key: "506662", sign_method: "sha256", access_token: "tok" } });
    await darazRequest("/product/create", { method: "POST", params: { payload: "<Request/>" } });
    expect(fake.calls[1]).toMatchObject({ method: "POST", params: { payload: "<Request/>" } });
  });

  it("turns code != 0 into an error with code, message and request_id", async () => {
    vi.stubGlobal("fetch", fakeDaraz({ "/seller/get": () => Response.json({ code: "IllegalAccessToken", message: "bad token", request_id: "abc" }) }).fetchFn);
    const error = await darazRequest("/seller/get").catch((e) => e);
    expect(error).toBeInstanceOf(DarazApiError);
    expect(error).toMatchObject({ code: "IllegalAccessToken", message: "bad token", requestId: "abc" });
  });

  it("retries network errors and rate limits with backoff, at most 3 tries", async () => {
    let n = 0;
    const fake = fakeDaraz({
      "/seller/get": () => {
        n += 1;
        return n < 3 ? Response.json({ code: "ApiCallLimit", message: "slow down" }) : { data: { name: "ok" } };
      },
    });
    vi.stubGlobal("fetch", fake.fetchFn);
    expect((await darazRequest("/seller/get", { retryDelayMs: 1 })).data.name).toBe("ok");
    expect(n).toBe(3);

    const failing = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    vi.stubGlobal("fetch", failing);
    await expect(darazRequest("/seller/get", { retryDelayMs: 1 })).rejects.toMatchObject({ code: "NetworkError" });
    expect(failing).toHaveBeenCalledTimes(3);
  });
});

describe("tokens", () => {
  beforeEach(goLive);
  const tokenResponse = { access_token: "AT-1", refresh_token: "RT-1", expires_in: 3600, refresh_expires_in: 2592000, account: "seller@x.pk", country_user_info: [{ country: "pk", seller_id: "1001", user_id: "2002", short_code: "PK1" }] };

  it("stores tokens encrypted with the seller from country_user_info", async () => {
    const account = await saveTokens(user._id, tokenResponse);
    const raw = await DarazAccount.findById(account._id).select("+accessToken +refreshToken").lean();
    expect(raw).toMatchObject({ sellerId: "1001", shortCode: "PK1", country: "PK", account: "seller@x.pk", status: "active", isMock: false });
    expect(raw.accessToken).not.toContain("AT-1");
    expect(decryptSecret(raw.accessToken)).toBe("AT-1");
    // The same Daraz shop can't be linked to a second SmartSell user.
    const other = await createUser();
    await expect(saveTokens(other._id, tokenResponse)).rejects.toMatchObject({ code: "SellerLinkedElsewhere" });
  });

  it("refreshes an access token that expires within 5 minutes", async () => {
    const account = await saveTokens(user._id, { ...tokenResponse, expires_in: 60 });
    const fake = fakeDaraz({ "/auth/token/refresh": (params) => ({ access_token: "AT-2", refresh_token: "RT-2", expires_in: 3600, refresh_token_in: params.refresh_token }) });
    vi.stubGlobal("fetch", fake.fetchFn);
    expect(await getValidAccessToken(account)).toBe("AT-2");
    expect(fake.calls[0].params.refresh_token).toBe("RT-1");
    const raw = await DarazAccount.findById(account._id).select("+accessToken +refreshToken").lean();
    expect(decryptSecret(raw.refreshToken)).toBe("RT-2");
    // Fresh token now: no further call.
    expect(await getValidAccessToken(account)).toBe("AT-2");
    expect(fake.calls).toHaveLength(1);
  });

  it("marks the shop expired when the refresh token is no longer valid", async () => {
    const account = await saveTokens(user._id, { ...tokenResponse, expires_in: 1, refresh_expires_in: 1 }, { now: Date.now() - 10000 });
    await expect(getValidAccessToken(account)).rejects.toBeInstanceOf(DarazReconnectRequiredError);
    expect((await DarazAccount.findById(account._id).lean()).status).toBe("expired");
  });
});

describe("OAuth routes", () => {
  it("mock connect creates the demo shop once and seeds fixtures", async () => {
    const res = await connect.GET(req("GET", "/api/daraz/connect", cookie));
    expect(location(res).pathname).toBe("/dashboard/ecommerce/integration");
    expect(location(res).searchParams.get("daraz")).toBe("connected");
    await connect.GET(req("GET", "/api/daraz/connect", cookie));
    expect(await DarazAccount.countDocuments({ user: user._id })).toBe(1);
    expect(await DarazProduct.countDocuments({ user: user._id, isMock: true })).toBe(6);
    expect(await DarazOrder.countDocuments({ user: user._id, isMock: true })).toBe(10);
    const account = await DarazAccount.findOne({ user: user._id }).lean();
    expect(account.sellerId).toBe(`MOCK-${user._id}`);
  });

  it("connect without a session goes to Login", async () => {
    expect(location(await connect.GET(req("GET", "/api/daraz/connect"))).pathname).toBe("/Login");
  });

  it("live connect sets a state cookie and redirects to Daraz", async () => {
    goLive();
    const res = await connect.GET(req("GET", "/api/daraz/connect", cookie));
    const url = location(res);
    expect(url.origin + url.pathname).toBe(LIVE_ENV.DARAZ_AUTH_URL);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ response_type: "code", force_auth: "true", client_id: "506662", redirect_uri: LIVE_ENV.DARAZ_REDIRECT_URI });
    const set = jar.sets[0];
    expect(set.value.split(".")).toEqual([url.searchParams.get("state"), String(user._id)]);
    expect(set.options).toMatchObject({ httpOnly: true, sameSite: "lax", maxAge: 600 });
  });

  it("live connect without configuration reports it instead of failing", async () => {
    process.env.DARAZ_MODE = "live";
    const res = await connect.GET(req("GET", "/api/daraz/connect", cookie));
    expect(location(res).searchParams.get("reason")).toBe("not_configured");
  });

  it("callback checks the state, exchanges the code, stores tokens and syncs", async () => {
    goLive();
    await connect.GET(req("GET", "/api/daraz/connect", cookie));
    const state = jar.values.get("daraz_oauth_state").split(".")[0];

    // Wrong state: refused, cookie deleted.
    let res = await callback.GET(req("GET", "/api/daraz/callback?code=c1&state=forged", cookie));
    expect(location(res).searchParams.get("reason")).toBe("invalid_state");
    expect(jar.values.has("daraz_oauth_state")).toBe(false);

    await connect.GET(req("GET", "/api/daraz/connect", cookie));
    const state2 = jar.values.get("daraz_oauth_state").split(".")[0];
    expect(state2).not.toBe(state);
    const fake = fakeDaraz({
      "/auth/token/create": (params) => {
        expect(params.code).toBe("c2");
        return { access_token: "AT", refresh_token: "RT", expires_in: 3600, refresh_expires_in: 99999, country_user_info: [{ country: "pk", seller_id: "777" }] };
      },
      "/products/get": () => ({ data: productsGet.data }),
      "/orders/get": () => ({ data: { orders: [] } }),
    });
    vi.stubGlobal("fetch", fake.fetchFn);
    res = await callback.GET(req("GET", `/api/daraz/callback?code=c2&state=${state2}`, cookie));
    expect(location(res).searchParams.get("daraz")).toBe("connected");
    expect(await DarazAccount.findOne({ user: user._id }).lean()).toMatchObject({ sellerId: "777", isMock: false });
    expect(await DarazProduct.countDocuments({ user: user._id, isMock: false })).toBe(6);

    // A state issued to another user is refused.
    const other = await createUser();
    jar.values.set("daraz_oauth_state", `${state2}.${user._id}`);
    res = await callback.GET(req("GET", `/api/daraz/callback?code=c3&state=${state2}`, sessionCookieFor(other)));
    expect(location(res).searchParams.get("reason")).toBe("invalid_state");
  });
});

// ── Phase 2–3 ───────────────────────────────────────────────────────────
describe("mappers", () => {
  it("map real-shaped products and orders, keeping only first name and city", () => {
    expect(money("3,499.00")).toBe(3499);
    expect(darazDate("2026-11-28 14:20:00 +0500").toISOString()).toBe("2026-11-28T09:20:00.000Z");
    const jacket = mapProduct(productsGet.data.products[0]);
    expect(jacket).toMatchObject({ name: "Men's Winter Puffer Jacket - Warm Quilted Hooded Zipper Jacket", brand: "No Brand" });
    expect(jacket.skus.map((s) => [s.size, s.color, s.price, s.quantity])).toEqual([["M", "Black", 3499, 10], ["L", "Black", 3499, 10], ["XL", "Black", 3499, 10]]);
    const order = mapOrder(ordersGet.data.orders[0], orderItemsGet.data["500001"]);
    expect(order).toMatchObject({ orderId: "500001", status: "pending", customerName: "Ahmed", city: "Lahore", price: 3499, paymentMethod: "COD" });
    expect(JSON.stringify(order)).not.toMatch(/last_name|address|phone/);
    expect(ordersGet.data.orders.map((o) => o.statuses[0]).sort()).toEqual(
      ["canceled", "delivered", "delivered", "pending", "pending", "pending", "ready_to_ship", "ready_to_ship", "returned", "shipped"],
    );
    expect(productsGet.data.products.some((p) => p.skus.every((s) => s.quantity <= 3))).toBe(true);
  });
});

describe("products API (mock)", () => {
  beforeEach(async () => {
    await connect.GET(req("GET", "/api/daraz/connect", cookie));
  });

  it("lists, searches, filters and pages", async () => {
    let body = await (await productsRoute.GET(req("GET", "/api/daraz/products", cookie))).json();
    expect(body.total).toBe(6);
    body = await (await productsRoute.GET(req("GET", "/api/daraz/products?search=puffer", cookie))).json();
    expect(body.products.map((x) => x.itemId)).toEqual(["2001001"]);
    expect(body.products[0].stock).toBe(30);
    body = await (await productsRoute.GET(req("GET", "/api/daraz/products?status=inactive", cookie))).json();
    expect(body.total).toBe(1);
    body = await (await productsRoute.GET(req("GET", "/api/daraz/products?limit=4&page=2", cookie))).json();
    expect(body.products).toHaveLength(2);
    expect((await productsRoute.GET(req("GET", "/api/daraz/products?status=bogus", cookie))).status).toBe(400);
  });

  it("creates, edits, changes price/stock and deletes products", async () => {
    const created = await productsRoute.POST(
      req("POST", "/api/daraz/products", cookie, {
        name: "Leather Wallet",
        category: "10007",
        brand: "No Brand",
        images: ["https://example.com/w.jpg"],
        skus: [{ sellerSku: "WALLET-BRN", color: "Brown", price: 1499, quantity: 12 }],
        packageInfo: { weight: 0.3, length: 12, width: 10, height: 3 },
      }),
    );
    expect(created.status).toBe(200);
    const { product } = await created.json();
    expect(product).toMatchObject({ name: "Leather Wallet", stock: 12, isMock: true });

    const id = product.itemId;
    const edited = await (await productRoute.PATCH(req("PATCH", `/api/daraz/products/${id}`, cookie, { name: "Leather Wallet (Brown)" }), p({ itemId: id }))).json();
    expect(edited.product.name).toBe("Leather Wallet (Brown)");

    const ps = await priceStockRoute.PATCH(req("PATCH", `/api/daraz/products/${id}/price-stock`, cookie, { skus: [{ sellerSku: "WALLET-BRN", price: 1299, quantity: 2 }] }), p({ itemId: id }));
    expect(await ps.json()).toMatchObject({ pendingSync: false, product: { skus: [{ price: 1299, quantity: 2 }] } });
    expect((await priceStockRoute.PATCH(req("PATCH", `/api/daraz/products/${id}/price-stock`, cookie, { skus: [{ sellerSku: "NOPE", price: 1 }] }), p({ itemId: id }))).status).toBe(400);

    expect(await (await productRoute.DELETE(req("DELETE", `/api/daraz/products/${id}`, cookie), p({ itemId: id }))).json()).toMatchObject({ deleted: true });
    expect((await productRoute.GET(req("GET", `/api/daraz/products/${id}`, cookie), p({ itemId: id }))).status).toBe(404);
  });

  it("validates input", async () => {
    const bad = [
      {},
      { name: "X", category: "1", skus: [{ sellerSku: "A", price: 1, quantity: 1 }] },
      { name: "Wallet", category: "abc", skus: [{ sellerSku: "A", price: 1, quantity: 1 }] },
      { name: "Wallet", category: "1", skus: [] },
      { name: "Wallet", category: "1", images: ["http://insecure"], skus: [{ sellerSku: "A", price: 1, quantity: 1 }] },
      { name: "Wallet", category: "1", skus: [{ sellerSku: "A", price: -1, quantity: 1 }] },
      { name: "Wallet", category: "1", skus: [{ sellerSku: "A", price: 1, quantity: 1.5 }] },
    ];
    for (const body of bad) expect((await productsRoute.POST(req("POST", "/api/daraz/products", cookie, body))).status).toBe(400);
    expect((await productRoute.GET(req("GET", "/api/daraz/products/abc", cookie), p({ itemId: "abc" }))).status).toBe(400);
  });

  it("never shows or changes another seller's products", async () => {
    const other = await createUser();
    const otherCookie = sessionCookieFor(other);
    expect((await productsRoute.GET(req("GET", "/api/daraz/products", otherCookie))).status).toBe(409);
    await connect.GET(req("GET", "/api/daraz/connect", otherCookie));
    // Both demo shops have item 2001001: each sees and edits only its own.
    await priceStockRoute.PATCH(req("PATCH", "/api/daraz/products/2001001/price-stock", otherCookie, { skus: [{ sellerSku: "PUFFER-BLK-M", quantity: 0 }] }), p({ itemId: "2001001" }));
    const mine = await (await productRoute.GET(req("GET", "/api/daraz/products/2001001", cookie), p({ itemId: "2001001" }))).json();
    expect(mine.product.skus[0].quantity).toBe(10);
    for (const route of [productsRoute.GET, statusRoute.GET, sellerRoute.GET, ordersRoute.GET]) expect((await route(req("GET", "/api/x"))).status).toBe(401);
  });
});

describe("orders API (mock)", () => {
  beforeEach(async () => {
    await connect.GET(req("GET", "/api/daraz/connect", cookie));
  });

  it("lists with status counts and filters", async () => {
    let body = await (await ordersRoute.GET(req("GET", "/api/daraz/orders", cookie))).json();
    expect(body.total).toBe(10);
    expect(body.counts).toMatchObject({ pending: 3, ready_to_ship: 2, shipped: 1, delivered: 2, canceled: 1, returned: 1 });
    body = await (await ordersRoute.GET(req("GET", "/api/daraz/orders?status=pending", cookie))).json();
    expect(body.orders.every((o) => o.status === "pending" && o.actions.includes("pack"))).toBe(true);
    expect((await ordersRoute.GET(req("GET", "/api/daraz/orders?from=2026-1-1", cookie))).status).toBe(400);
  });

  it("packs, marks ready to ship and cancels only from valid statuses", async () => {
    const detail = await (await orderRoute.GET(req("GET", "/api/daraz/orders/500001", cookie), p({ orderId: "500001" }))).json();
    expect(detail.order.items).toHaveLength(1);
    expect(detail.cancelReasons.length).toBeGreaterThan(0);

    expect((await rtsRoute.POST(req("POST", "/api/daraz/orders/500001/rts", cookie, {}), p({ orderId: "500001" }))).status).toBe(409);
    const packed = await (await packRoute.POST(req("POST", "/api/daraz/orders/500001/pack", cookie, {}), p({ orderId: "500001" }))).json();
    expect(packed.order).toMatchObject({ status: "packed", actions: ["rts", "cancel"] });
    const rts = await (await rtsRoute.POST(req("POST", "/api/daraz/orders/500001/rts", cookie, {}), p({ orderId: "500001" }))).json();
    expect(rts.order.status).toBe("ready_to_ship");
    expect((await cancelRoute.POST(req("POST", "/api/daraz/orders/500001/cancel", cookie, { reasonId: 15 }), p({ orderId: "500001" }))).status).toBe(409);

    expect((await cancelRoute.POST(req("POST", "/api/daraz/orders/500002/cancel", cookie, { reasonId: 999 }), p({ orderId: "500002" }))).status).toBe(400);
    const canceled = await (await cancelRoute.POST(req("POST", "/api/daraz/orders/500002/cancel", cookie, { reasonId: 15 }), p({ orderId: "500002" }))).json();
    expect(canceled.order).toMatchObject({ status: "canceled", actions: [] });
    expect((await packRoute.POST(req("POST", "/api/daraz/orders/500003/pack", cookie, { orderItemIds: ["1"] }), p({ orderId: "500003" }))).status).toBe(400);
    expect((await orderRoute.GET(req("GET", "/api/daraz/orders/999", cookie), p({ orderId: "999" }))).status).toBe(404);
  });
});

// ── Phase 4 ─────────────────────────────────────────────────────────────
describe("sync", () => {
  it("mock sync adds new orders, moves statuses on, and logs the run", async () => {
    await connect.GET(req("GET", "/api/daraz/connect", cookie));
    const account = await DarazAccount.findOne({ user: user._id }).lean();
    const result = await syncAccount(account);
    expect(result.products.status).toBe("success");
    expect(result.orders.itemsSynced).toBeGreaterThan(0);
    expect(await DarazOrder.countDocuments({ user: user._id })).toBeGreaterThan(10);
    expect(await SyncLog.countDocuments({ darazAccount: account._id, status: "success" })).toBe(2);
    expect((await DarazAccount.findById(account._id).lean()).lastSyncedAt).toBeInstanceOf(Date);
  });

  it("live sync pulls incrementally and pages, and failed price changes are retried", async () => {
    goLive();
    const account = await saveTokens(user._id, { access_token: "AT", refresh_token: "RT", expires_in: 3600, refresh_expires_in: 99999, country_user_info: [{ seller_id: "555" }] });
    let failPrice = true;
    const fake = fakeDaraz({
      "/products/get": (params) => ({ data: { products: Number(params.offset) === 0 ? productsGet.data.products : [] } }),
      "/orders/get": () => ({ data: ordersGet.data }),
      "/order/items/get": (params) => ({ data: orderItemsGet.data[params.order_id] || [] }),
      "/product/price_quantity/update": () => (failPrice ? Response.json({ code: "InternalError", message: "down" }) : { data: {} }),
    });
    vi.stubGlobal("fetch", fake.fetchFn);

    const first = await syncAccount(account.toObject());
    expect(first).toMatchObject({ products: { status: "success", itemsSynced: 6 }, orders: { status: "success", itemsSynced: 10 } });
    const firstAfter = fake.calls.find((c) => c.path === "/products/get").params.update_after;
    expect(Date.now() - Date.parse(firstAfter)).toBeGreaterThan(29 * 86400000);

    // Price change while Daraz is down: saved, pending, 202.
    const res = await priceStockRoute.PATCH(req("PATCH", "/api/daraz/products/2001001/price-stock", cookie, { skus: [{ sellerSku: "PUFFER-BLK-M", price: 3299 }] }), p({ itemId: "2001001" }));
    expect(res.status).toBe(202);
    expect(await DarazProduct.findOne({ itemId: "2001001", user: user._id }).lean()).toMatchObject({ pendingSync: true });

    // Next run: incremental, keeps the local change, and retries it.
    failPrice = false;
    fake.calls.length = 0;
    await syncAccount((await DarazAccount.findById(account._id).lean()));
    const secondAfter = fake.calls.find((c) => c.path === "/products/get").params.update_after;
    expect(Date.parse(secondAfter)).toBeGreaterThan(Date.parse(firstAfter));
    const jacket = await DarazProduct.findOne({ itemId: "2001001", user: user._id }).lean();
    expect(jacket.pendingSync).toBe(false);
    expect(jacket.skus.find((s) => s.sellerSku === "PUFFER-BLK-M").price).toBe(3299);
    expect(fake.calls.some((c) => c.path === "/product/price_quantity/update" && c.params.payload.includes("<SellerSku>PUFFER-BLK-M</SellerSku>"))).toBe(true);
  });

  it("a failing shop is logged and does not stop the others", async () => {
    goLive();
    const broken = await saveTokens(user._id, { access_token: "AT", refresh_token: "RT", expires_in: 3600, refresh_expires_in: 99999, country_user_info: [{ seller_id: "1" }] });
    const other = await createUser();
    await saveTokens(other._id, { access_token: "AT2", refresh_token: "RT2", expires_in: 3600, refresh_expires_in: 99999, country_user_info: [{ seller_id: "2" }] });
    vi.stubGlobal("fetch", fakeDaraz({
      "/products/get": (params) => (params.access_token === "AT" ? Response.json({ code: "InvalidParameter", message: "boom" }) : { data: { products: [] } }),
      "/orders/get": () => ({ data: { orders: [] } }),
    }).fetchFn);
    const summary = await syncAllAccounts();
    expect(summary).toMatchObject({ accounts: 2, synced: 1, failed: 1 });
    expect(await SyncLog.findOne({ darazAccount: broken._id, status: "failed" }).lean()).toMatchObject({ type: "products" });
  });

  it("sync now is limited to once a minute; the cron needs the secret", async () => {
    await connect.GET(req("GET", "/api/daraz/connect", cookie));
    expect((await syncRoute.POST(req("POST", "/api/daraz/sync", cookie))).status).toBe(200);
    expect((await syncRoute.POST(req("POST", "/api/daraz/sync", cookie))).status).toBe(429);
    expect((await cronRoute.GET(req("GET", "/api/cron/daraz-sync"))).status).toBe(401);
    const cron = await cronRoute.GET(req("GET", "/api/cron/daraz-sync", null, undefined, { authorization: "Bearer cron-secret" }));
    expect(await cron.json()).toMatchObject({ success: true, accounts: 1, synced: 1 });
  });
});

describe("webhook", () => {
  const signed = (body) => crypto.createHmac("sha256", LIVE_ENV.DARAZ_APP_SECRET).update(LIVE_ENV.DARAZ_APP_KEY + body).digest("hex");

  it("verifies the signature and updates the order status", async () => {
    goLive();
    await saveTokens(user._id, { access_token: "AT", refresh_token: "RT", expires_in: 3600, country_user_info: [{ seller_id: "900" }] });
    const body = JSON.stringify({ seller_id: "900", message_type: 0, data: { trade_order_id: "123", order_status: "Shipped", status_update_time: 1764000000 } });
    expect((await webhookRoute.POST(req("POST", "/api/daraz/webhook", null, body, { authorization: "bad" }))).status).toBe(401);
    const res = await webhookRoute.POST(req("POST", "/api/daraz/webhook", null, body, { authorization: signed(body) }));
    expect(await res.json()).toMatchObject({ received: true, applied: true });
    expect(await DarazOrder.findOne({ orderId: "123" }).lean()).toMatchObject({ status: "shipped" });
    const other = JSON.stringify({ seller_id: "900", message_type: 3, data: {} });
    expect(await (await webhookRoute.POST(req("POST", "/api/daraz/webhook", null, other, { authorization: signed(other) }))).json()).toMatchObject({ ignored: "message_type" });
  });
});

describe("status and disconnect", () => {
  it("reports the connection and removes everything on disconnect", async () => {
    expect(await (await statusRoute.GET(req("GET", "/api/daraz/status", cookie))).json()).toMatchObject({ connected: false, mode: "mock" });
    await connect.GET(req("GET", "/api/daraz/connect", cookie));
    const status = await (await statusRoute.GET(req("GET", "/api/daraz/status", cookie))).json();
    expect(status).toMatchObject({ connected: true, mode: "mock", account: { isMock: true, status: "active" }, counts: { products: 6, orders: 10 } });
    expect(JSON.stringify(status)).not.toMatch(/accessToken|refreshToken/);
    expect((await (await sellerRoute.GET(req("GET", "/api/daraz/seller", cookie))).json()).seller).toMatchObject({ name: "SmartSell Demo Store", isMock: true });

    const res = await (await disconnectRoute.POST(req("POST", "/api/daraz/disconnect", cookie))).json();
    expect(res.removed).toMatchObject({ accounts: 1, products: 6, orders: 10 });
    expect(await DarazProduct.countDocuments({ user: user._id })).toBe(0);
  });

  it("token encryption round-trips with the shared helper", () => {
    expect(decryptSecret(encryptSecret("x"))).toBe("x");
  });
});
