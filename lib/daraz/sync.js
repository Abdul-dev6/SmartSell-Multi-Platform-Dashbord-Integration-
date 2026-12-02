import crypto from "node:crypto";
import DarazAccount from "@/models/DarazAccount";
import DarazProduct from "@/models/DarazProduct";
import DarazOrder from "@/models/DarazOrder";
import SyncLog from "@/models/SyncLog";
import User, { BLOCKED_STATUSES } from "@/models/User";
import connectDB from "@/lib/mongodb";
import { isMockMode } from "@/lib/daraz/config";
import { darazRequest, DarazApiError } from "@/lib/daraz/client";
import { getValidAccessToken, DarazReconnectRequiredError } from "@/lib/daraz/tokens";
import { mapOrder, mapProduct } from "@/lib/daraz/mappers";
import { pushPriceStock } from "@/lib/daraz/service";
import { logError, logInfo } from "@/lib/observability/log";

// Daraz → SmartSell sync.
//   - Incremental: asks Daraz only for what changed since the start of the
//     last successful run (first run: the last 30 days).
//   - Paginated: 100 per page, with a short pause between pages.
//   - Each run writes a SyncLog; an error stops that run and is logged, it
//     never stops other shops.
//   - Outbound retry: products with pendingSync=true (a price/stock change
//     Daraz didn't accept yet) are sent again.
//   - Mock shops: simulates 1–2 new orders and some status changes per run.

const PAGE = 100;
const FIRST_RUN_DAYS = 30;
const PAGE_DELAY_MS = 300;
const MAX_PAGES = 50;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function since(account, type, now) {
  const last = await SyncLog.findOne({ darazAccount: account._id, type, status: "success" }).sort({ startedAt: -1 }).select("startedAt").lean();
  return last?.startedAt || new Date(now.getTime() - FIRST_RUN_DAYS * 86400000);
}

async function run(account, type, now, body) {
  const startedAt = new Date();
  try {
    const itemsSynced = await body();
    await SyncLog.create({ user: account.user, darazAccount: account._id, type, startedAt, finishedAt: new Date(), status: "success", itemsSynced });
    return { type, status: "success", itemsSynced };
  } catch (error) {
    const message =
      error instanceof DarazReconnectRequiredError ? "reconnect_required" : error instanceof DarazApiError ? `${error.code}: ${error.message}` : error.name || "Error";
    await SyncLog.create({ user: account.user, darazAccount: account._id, type, startedAt, finishedAt: new Date(), status: "failed", error: String(message).slice(0, 300) });
    await DarazAccount.updateOne({ _id: account._id }, { $set: { lastError: String(message).slice(0, 300) } });
    logError(null, "daraz_sync_failed", null, { type, code: error.code || null });
    return { type, status: "failed", error: message };
  }
}

const isMock = (account) => account.isMock || isMockMode();

// ── Products ─────────────────────────────────────────────────────────────
export async function syncProducts(account, { now = new Date() } = {}) {
  return run(account, "products", now, async () => {
    if (isMock(account)) {
      // Nothing new arrives from a mock shop; just clear outbound changes.
      const pending = await DarazProduct.updateMany({ darazAccount: account._id, pendingSync: true }, { $set: { pendingSync: false, lastError: null } });
      return pending.modifiedCount;
    }
    const accessToken = await getValidAccessToken(account);
    const updateAfter = (await since(account, "products", now)).toISOString();
    let synced = 0;
    for (let page = 0, offset = 0; page < MAX_PAGES; page += 1, offset += PAGE) {
      const { data } = await darazRequest("/products/get", { accessToken, params: { filter: "all", update_after: updateAfter, limit: PAGE, offset } });
      const products = data?.products || [];
      if (products.length) {
        await DarazProduct.bulkWrite(
          products.map((p) => {
            const doc = mapProduct(p);
            return {
              updateOne: {
                // A local change not yet accepted by Daraz is not overwritten.
                filter: { darazAccount: account._id, itemId: doc.itemId, pendingSync: { $ne: true } },
                update: { $set: { ...doc, user: account.user, darazAccount: account._id, isMock: false } },
                upsert: true,
              },
            };
          }),
          { ordered: false },
        ).catch((error) => {
          // Duplicate key = the product exists with pendingSync: kept as is.
          if (error?.code !== 11000 && !error?.writeErrors?.every((e) => e.code === 11000)) throw error;
        });
        synced += products.length;
      }
      if (products.length < PAGE) break;
      await sleep(PAGE_DELAY_MS);
    }
    // Outbound retry.
    const pending = await DarazProduct.find({ darazAccount: account._id, pendingSync: true }).limit(50);
    for (const product of pending) {
      try {
        await pushPriceStock(account, product);
      } catch (error) {
        await DarazProduct.updateOne({ _id: product._id }, { $set: { lastError: String(error.message || "Retry failed").slice(0, 500) } });
      }
    }
    return synced;
  });
}

// ── Orders ───────────────────────────────────────────────────────────────
const NEXT_MOCK_STATUS = { pending: "packed", packed: "ready_to_ship", ready_to_ship: "shipped", shipped: "delivered" };
const MOCK_NAMES = ["Ali", "Noor", "Hassan", "Iqra", "Danish", "Mehwish"];
const MOCK_CITIES = ["Lahore", "Karachi", "Islamabad", "Quetta", "Hyderabad", "Gujranwala"];

async function simulateMockOrders(account, now) {
  const products = await DarazProduct.find({ darazAccount: account._id, "skus.quantity": { $gt: 0 } }).select("name skus").lean();
  let changed = 0;
  const newOrders = products.length ? crypto.randomInt(1, 3) : 0;
  for (let i = 0; i < newOrders; i += 1) {
    const product = products[crypto.randomInt(0, products.length)];
    const sku = product.skus.find((s) => s.quantity > 0) || product.skus[0];
    const orderId = String(600000 + crypto.randomInt(0, 399999));
    await DarazOrder.updateOne(
      { darazAccount: account._id, orderId },
      {
        $setOnInsert: {
          user: account.user,
          darazAccount: account._id,
          orderId,
          orderNumber: String(Number(orderId) + 100000000),
          status: "pending",
          customerName: MOCK_NAMES[crypto.randomInt(0, MOCK_NAMES.length)],
          city: MOCK_CITIES[crypto.randomInt(0, MOCK_CITIES.length)],
          price: sku.price,
          paymentMethod: "COD",
          items: [{ orderItemId: String(800000 + crypto.randomInt(0, 199999)), name: product.name, sku: sku.sellerSku, quantity: 1, price: sku.price, status: "pending" }],
          createdAtDaraz: now,
          updatedAtDaraz: now,
          isMock: true,
        },
      },
      { upsert: true },
    );
    changed += 1;
  }
  // Move one or two orders a step forward.
  const movable = await DarazOrder.find({ darazAccount: account._id, status: { $in: ["packed", "ready_to_ship", "shipped"] } }).limit(10);
  for (const order of movable.sort(() => crypto.randomInt(0, 3) - 1).slice(0, crypto.randomInt(1, 3))) {
    const next = NEXT_MOCK_STATUS[order.status];
    order.status = next;
    order.items.forEach((item) => (item.status = next));
    order.updatedAtDaraz = now;
    await order.save();
    changed += 1;
  }
  return changed;
}

export async function syncOrders(account, { now = new Date() } = {}) {
  return run(account, "orders", now, async () => {
    if (isMock(account)) return simulateMockOrders(account, now);
    const accessToken = await getValidAccessToken(account);
    const updateAfter = (await since(account, "orders", now)).toISOString();
    let synced = 0;
    for (let page = 0, offset = 0; page < MAX_PAGES; page += 1, offset += PAGE) {
      const { data } = await darazRequest("/orders/get", { accessToken, params: { update_after: updateAfter, sort_by: "updated_at", sort_direction: "ASC", limit: PAGE, offset } });
      const orders = data?.orders || [];
      for (const order of orders) {
        const { data: items } = await darazRequest("/order/items/get", { accessToken, params: { order_id: order.order_id } });
        const doc = mapOrder(order, Array.isArray(items) ? items : []);
        await DarazOrder.updateOne(
          { darazAccount: account._id, orderId: doc.orderId },
          { $set: { ...doc, user: account.user, darazAccount: account._id, isMock: false } },
          { upsert: true },
        );
        synced += 1;
        await sleep(50);
      }
      if (orders.length < PAGE) break;
      await sleep(PAGE_DELAY_MS);
    }
    return synced;
  });
}

// Both syncs for one shop; updates lastSyncedAt when both succeed.
export async function syncAccount(account, { now = new Date() } = {}) {
  const products = await syncProducts(account, { now });
  const orders = await syncOrders(account, { now });
  if (products.status === "success" && orders.status === "success") {
    await DarazAccount.updateOne({ _id: account._id }, { $set: { lastSyncedAt: new Date(), lastError: null } });
  }
  return { products, orders };
}

// Cron: every active shop, one at a time, within the time budget. One shop's
// failure never stops the others. Shops of suspended or deleting users are skipped.
export async function syncAllAccounts({ deadline = Date.now() + 50000, now = new Date() } = {}) {
  await connectDB();
  const blocked = await User.distinct("_id", { status: { $in: BLOCKED_STATUSES } });
  const accounts = await DarazAccount.find({ status: "active", ...(blocked.length ? { user: { $nin: blocked } } : {}) })
    .sort({ lastSyncedAt: 1 })
    .lean();
  const summary = { accounts: accounts.length, synced: 0, failed: 0, skipped: 0 };
  for (const account of accounts) {
    if (Date.now() >= deadline) {
      summary.skipped += 1;
      continue;
    }
    try {
      const result = await syncAccount(account, { now });
      if (result.products.status === "success" && result.orders.status === "success") summary.synced += 1;
      else summary.failed += 1;
    } catch (error) {
      summary.failed += 1;
      logError(null, "daraz_account_sync_crashed", error, { message: false });
    }
  }
  logInfo(null, "daraz_cron_finished", summary);
  return summary;
}

// Webhook: a pushed order status change (message_type 0). Updates the order
// if SmartSell has it, or stores a minimal record the next sync fills in.
export async function applyOrderPush(message) {
  await connectDB();
  const sellerId = message?.seller_id !== undefined ? String(message.seller_id) : null;
  const data = message?.data || {};
  const orderId = data.trade_order_id !== undefined ? String(data.trade_order_id) : null;
  if (!sellerId || !orderId || !data.order_status) return { applied: false, reason: "incomplete" };
  const account = await DarazAccount.findOne({ sellerId, isMock: false }).lean();
  if (!account) return { applied: false, reason: "unknown_seller" };
  const at = data.status_update_time ? new Date(Number(data.status_update_time) * (String(data.status_update_time).length <= 10 ? 1000 : 1)) : new Date();
  await DarazOrder.updateOne(
    { darazAccount: account._id, orderId },
    {
      $set: { status: String(data.order_status).toLowerCase(), updatedAtDaraz: at },
      $setOnInsert: { user: account.user, darazAccount: account._id, orderId, isMock: false },
    },
    { upsert: true },
  );
  return { applied: true };
}

