import crypto from "node:crypto";
import DarazAccount from "@/models/DarazAccount";
import DarazProduct from "@/models/DarazProduct";
import DarazOrder from "@/models/DarazOrder";
import SyncLog from "@/models/SyncLog";
import connectDB from "@/lib/mongodb";
import { isMockMode } from "@/lib/daraz/config";
import { darazRequest, DarazApiError } from "@/lib/daraz/client";
import { getValidAccessToken, DarazReconnectRequiredError } from "@/lib/daraz/tokens";
import { toXml } from "@/lib/daraz/xml";
import { mapOrderItem, mapProduct } from "@/lib/daraz/mappers";
import { MOCK_SELLER } from "@/lib/daraz/mock/seed";

// Daraz operations for the signed-in seller's shop. Every function:
//   - finds the user's own DarazAccount (never another user's)
//   - MOCK (DARAZ_MODE=mock, or a mock shop): reads/writes MongoDB only
//   - LIVE: calls Daraz with a valid access token, then updates MongoDB
// Errors are DarazServiceError with an HTTP status and a code for the route.

export class DarazServiceError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = "DarazServiceError";
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

// ── Account ──────────────────────────────────────────────────────────────
export async function getAccount(userId, { required = true } = {}) {
  await connectDB();
  const account = await DarazAccount.findOne({ user: userId }).sort({ updatedAt: -1 }).lean();
  if (!account && required) throw new DarazServiceError(409, "not_connected", "Connect your Daraz shop on the Integrations page first.");
  return account;
}

const mockFor = (account) => account.isMock || isMockMode();

function requireActive(account) {
  if (account.status !== "active") throw new DarazServiceError(409, "reconnect_required", "Your Daraz authorization has expired. Reconnect Daraz on the Integrations page.");
}

// Calls Daraz for a live shop; maps Daraz failures to service errors.
async function live(account, apiPath, options = {}) {
  requireActive(account);
  try {
    const accessToken = await getValidAccessToken(account);
    return await darazRequest(apiPath, { ...options, accessToken });
  } catch (error) {
    if (error instanceof DarazReconnectRequiredError) throw new DarazServiceError(409, "reconnect_required", error.message);
    if (error instanceof DarazApiError) {
      throw new DarazServiceError(502, "daraz_error", `Daraz: ${error.message}`, { darazCode: error.code, requestId: error.requestId });
    }
    throw error;
  }
}

// ── Seller ───────────────────────────────────────────────────────────────
export async function getSeller(userId) {
  const account = await getAccount(userId);
  if (mockFor(account)) {
    return { name: MOCK_SELLER.name, sellerId: account.sellerId, shortCode: MOCK_SELLER.short_code, location: MOCK_SELLER.location, verified: true, isMock: true };
  }
  const { data } = await live(account, "/seller/get");
  if (data?.name && data.name !== account.shopName) await DarazAccount.updateOne({ _id: account._id }, { $set: { shopName: String(data.name).slice(0, 200) } });
  return { name: data?.name || null, sellerId: account.sellerId, shortCode: data?.short_code || account.shortCode || null, location: data?.location || null, verified: Boolean(data?.verified), isMock: false };
}

// ── Products ─────────────────────────────────────────────────────────────
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function toClientProduct(p) {
  return {
    itemId: p.itemId,
    name: p.name,
    category: p.category || null,
    brand: p.brand || null,
    description: p.description || "",
    images: p.images || [],
    skus: (p.skus || []).map((s) => ({ sellerSku: s.sellerSku, skuId: s.skuId || null, color: s.color || null, size: s.size || null, price: s.price ?? null, specialPrice: s.specialPrice ?? null, quantity: s.quantity ?? 0, status: s.status || null })),
    stock: (p.skus || []).reduce((n, s) => n + (s.quantity || 0), 0),
    status: p.status || null,
    isMock: Boolean(p.isMock),
    pendingSync: Boolean(p.pendingSync),
    lastError: p.lastError || null,
    updatedAtDaraz: p.updatedAtDaraz || null,
  };
}

// Listing always reads MongoDB (kept current by sync), so it is fast and
// works the same in both modes.
export async function listProducts(userId, { search = "", status = "all", page = 1, limit = 20 } = {}) {
  const account = await getAccount(userId);
  const filter = { user: userId, darazAccount: account._id };
  if (status !== "all") filter.status = status;
  if (search) {
    const re = { $regex: escapeRegex(search), $options: "i" };
    filter.$or = [{ name: re }, { "skus.sellerSku": re }, { brand: re }];
  }
  const [total, docs] = await Promise.all([
    DarazProduct.countDocuments(filter),
    DarazProduct.find(filter).sort({ updatedAtDaraz: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
  ]);
  return { total, page, limit, products: docs.map(toClientProduct) };
}

async function ownedProduct(userId, account, itemId) {
  const doc = await DarazProduct.findOne({ user: userId, darazAccount: account._id, itemId: String(itemId) });
  if (!doc) throw new DarazServiceError(404, "not_found", "Product not found.");
  return doc;
}

export async function getProduct(userId, itemId) {
  const account = await getAccount(userId);
  return toClientProduct(await ownedProduct(userId, account, itemId));
}

// Re-reads one product from Daraz and stores it.
async function refreshProduct(account, itemId) {
  const { data } = await live(account, "/product/item/get", { params: { item_id: itemId } });
  const doc = mapProduct(data);
  return DarazProduct.findOneAndUpdate(
    { darazAccount: account._id, itemId: doc.itemId },
    { $set: { ...doc, user: account.user, darazAccount: account._id, isMock: false, pendingSync: false, lastError: null } },
    { upsert: true, returnDocument: "after" },
  );
}

// Daraz needs product images hosted on Daraz: /image/migrate copies an
// image from a public URL and returns its Daraz URL.
export async function uploadImageFromUrl(userId, url, { account } = {}) {
  account = account || (await getAccount(userId));
  if (mockFor(account)) return url;
  const { data } = await live(account, "/image/migrate", { method: "POST", params: { payload: toXml({ Request: { Image: { Url: url } } }) } });
  return data?.image?.url || url;
}

function productXml({ itemId, category, name, brand, description, images, skus, packageInfo }) {
  return toXml({
    Request: {
      Product: {
        ItemId: itemId,
        PrimaryCategory: category,
        Images: images?.length ? { Image: images } : undefined,
        Attributes: { name, brand, description },
        Skus: {
          Sku: skus.map((s) => ({
            SkuId: s.skuId,
            SellerSku: s.sellerSku,
            color_family: s.color,
            size: s.size,
            quantity: s.quantity,
            price: s.price,
            special_price: s.specialPrice,
            package_weight: packageInfo?.weight,
            package_length: packageInfo?.length,
            package_width: packageInfo?.width,
            package_height: packageInfo?.height,
          })),
        },
      },
    },
  });
}

export async function createProduct(userId, data) {
  const account = await getAccount(userId);
  if (mockFor(account)) {
    const itemId = String(3000000 + crypto.randomInt(0, 999999));
    const doc = await DarazProduct.create({
      user: userId,
      darazAccount: account._id,
      itemId,
      name: data.name,
      category: data.category,
      brand: data.brand,
      description: data.description,
      images: data.images,
      skus: data.skus.map((s, i) => ({ ...s, skuId: String(Number(itemId) * 10 + i), status: "active" })),
      status: "active",
      isMock: true,
      updatedAtDaraz: new Date(),
    });
    return toClientProduct(doc);
  }
  const images = [];
  for (const url of data.images || []) images.push(await uploadImageFromUrl(userId, url, { account }));
  const { data: created } = await live(account, "/product/create", { method: "POST", params: { payload: productXml({ ...data, images }) } });
  return toClientProduct(await refreshProduct(account, created.item_id));
}

export async function updateProduct(userId, itemId, data) {
  const account = await getAccount(userId);
  const product = await ownedProduct(userId, account, itemId);
  const merged = {
    name: data.name ?? product.name,
    brand: data.brand ?? product.brand,
    description: data.description ?? product.description,
    category: data.category ?? product.category,
    images: data.images ?? product.images,
    skus: data.skus ?? product.skus.map((s) => s.toObject()),
  };
  if (mockFor(account)) {
    Object.assign(product, merged, { updatedAtDaraz: new Date() });
    await product.save();
    return toClientProduct(product);
  }
  const images = [];
  for (const url of merged.images || []) images.push(/daraz|slatic|alicdn/i.test(url) ? url : await uploadImageFromUrl(userId, url, { account }));
  await live(account, "/product/update", { method: "POST", params: { payload: productXml({ ...merged, images, itemId, packageInfo: data.packageInfo }) } });
  return toClientProduct(await refreshProduct(account, itemId));
}

// Price/stock changes are saved in MongoDB first, then sent to Daraz. If
// Daraz fails, the product keeps pendingSync=true and lastError, and the
// sync job sends it again. `changes`: [{ sellerSku, price?, specialPrice?, quantity? }]
export async function updatePriceStock(userId, itemId, changes) {
  const account = await getAccount(userId);
  const product = await ownedProduct(userId, account, itemId);
  const bySku = new Map(product.skus.map((s) => [s.sellerSku, s]));
  for (const change of changes) {
    const sku = bySku.get(change.sellerSku);
    if (!sku) throw new DarazServiceError(400, "unknown_sku", `SKU ${change.sellerSku} is not part of this product.`);
    if (change.price !== undefined) sku.price = change.price;
    if (change.specialPrice !== undefined) sku.specialPrice = change.specialPrice;
    if (change.quantity !== undefined) sku.quantity = change.quantity;
  }
  product.pendingSync = true;
  product.lastError = null;
  await product.save();

  if (mockFor(account)) {
    product.pendingSync = false;
    product.updatedAtDaraz = new Date();
    await product.save();
    return { product: toClientProduct(product), synced: true };
  }
  try {
    await pushPriceStock(account, product);
    return { product: toClientProduct(await DarazProduct.findById(product._id)), synced: true };
  } catch (error) {
    const message = error instanceof DarazServiceError ? error.message : "Could not reach Daraz.";
    await DarazProduct.updateOne({ _id: product._id }, { $set: { pendingSync: true, lastError: message.slice(0, 500) } });
    return { product: toClientProduct(await DarazProduct.findById(product._id)), synced: false, error: message };
  }
}

// Sends a product's current prices and stock to Daraz
// (/product/price_quantity/update) and clears pendingSync on success.
export async function pushPriceStock(account, product) {
  const payload = toXml({
    Request: {
      Product: {
        Skus: {
          Sku: product.skus.map((s) => ({ ItemId: product.itemId, SkuId: s.skuId, SellerSku: s.sellerSku, Price: s.price, SalePrice: s.specialPrice, Quantity: s.quantity })),
        },
      },
    },
  });
  await live(account, "/product/price_quantity/update", { method: "POST", params: { payload } });
  await DarazProduct.updateOne({ _id: product._id }, { $set: { pendingSync: false, lastError: null, updatedAtDaraz: new Date() } });
}

// Removes SKUs from Daraz (/product/remove); the product is deleted from
// SmartSell when it has no SKUs left.
export async function removeProduct(userId, itemId, sellerSkus = null) {
  const account = await getAccount(userId);
  const product = await ownedProduct(userId, account, itemId);
  const skus = sellerSkus?.length ? sellerSkus : product.skus.map((s) => s.sellerSku);
  if (!mockFor(account)) {
    await live(account, "/product/remove", { method: "POST", params: { seller_sku_list: JSON.stringify(skus) } });
  }
  const remaining = product.skus.filter((s) => !skus.includes(s.sellerSku));
  if (remaining.length) {
    product.skus = remaining;
    await product.save();
    return { removed: skus, deleted: false };
  }
  await DarazProduct.deleteOne({ _id: product._id, user: userId });
  return { removed: skus, deleted: true };
}

// ── Orders ───────────────────────────────────────────────────────────────
export const ORDER_STATUSES = ["pending", "packed", "ready_to_ship", "shipped", "delivered", "canceled", "returned", "failed"];
// Which actions an order allows, by status.
export const ORDER_ACTIONS = {
  pack: ["pending"],
  rts: ["packed"],
  cancel: ["pending", "packed"],
};
// Seller cancellation reasons (Daraz reason IDs).
export const CANCEL_REASONS = [
  { id: 15, label: "Out of stock" },
  { id: 21, label: "Wrong price or pricing error" },
  { id: 22, label: "Customer requested cancellation" },
];

export function toClientOrder(o) {
  return {
    orderId: o.orderId,
    orderNumber: o.orderNumber || null,
    status: o.status || null,
    customerName: o.customerName || null,
    city: o.city || null,
    price: o.price ?? null,
    paymentMethod: o.paymentMethod || null,
    itemCount: (o.items || []).reduce((n, i) => n + (i.quantity || 1), 0),
    items: (o.items || []).map((i) => ({ orderItemId: i.orderItemId, name: i.name, sku: i.sku, quantity: i.quantity || 1, price: i.price ?? null, status: i.status || null })),
    createdAtDaraz: o.createdAtDaraz || null,
    updatedAtDaraz: o.updatedAtDaraz || null,
    isMock: Boolean(o.isMock),
    actions: Object.entries(ORDER_ACTIONS).filter(([, statuses]) => statuses.includes(o.status)).map(([action]) => action),
  };
}

export async function listOrders(userId, { status = "all", from = null, to = null, page = 1, limit = 20 } = {}) {
  const account = await getAccount(userId);
  const filter = { user: userId, darazAccount: account._id };
  if (status !== "all") filter.status = status;
  if (from || to) filter.createdAtDaraz = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  const [total, docs, counts] = await Promise.all([
    DarazOrder.countDocuments(filter),
    DarazOrder.find(filter).sort({ createdAtDaraz: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    DarazOrder.aggregate([{ $match: { user: account.user, darazAccount: account._id } }, { $group: { _id: "$status", n: { $sum: 1 } } }]),
  ]);
  return { total, page, limit, counts: Object.fromEntries(counts.map((c) => [c._id, c.n])), orders: docs.map(toClientOrder) };
}

async function ownedOrder(userId, account, orderId) {
  const doc = await DarazOrder.findOne({ user: userId, darazAccount: account._id, orderId: String(orderId) });
  if (!doc) throw new DarazServiceError(404, "not_found", "Order not found.");
  return doc;
}

// The order with its items (fetched from Daraz for live shops).
export async function getOrderItems(userId, orderId) {
  const account = await getAccount(userId);
  const order = await ownedOrder(userId, account, orderId);
  if (!mockFor(account)) {
    const { data } = await live(account, "/order/items/get", { params: { order_id: order.orderId } });
    order.items = (Array.isArray(data) ? data : []).map(mapOrderItem);
    await order.save();
  }
  return toClientOrder(order);
}

async function orderAction(userId, orderId, action, orderItemIds, callDaraz, nextStatus) {
  const account = await getAccount(userId);
  const order = await ownedOrder(userId, account, orderId);
  if (!ORDER_ACTIONS[action].includes(order.status)) {
    throw new DarazServiceError(409, "invalid_status", `This order is ${String(order.status).replaceAll("_", " ")}, so it can't be ${action === "rts" ? "marked ready to ship" : action === "pack" ? "packed" : "cancelled"}.`);
  }
  const owned = new Set(order.items.map((i) => i.orderItemId));
  const ids = orderItemIds?.length ? orderItemIds.map(String) : [...owned];
  if (!ids.length || ids.some((id) => !owned.has(id))) throw new DarazServiceError(400, "unknown_item", "Those items are not part of this order.");

  if (!mockFor(account)) await callDaraz(account, ids, order);
  for (const item of order.items) if (ids.includes(item.orderItemId)) item.status = nextStatus;
  if (order.items.every((i) => i.status === nextStatus)) order.status = nextStatus;
  order.updatedAtDaraz = new Date();
  await order.save();
  return toClientOrder(order);
}

// /order/fulfill/pack — packs the items (Daraz assigns the shipping provider).
export function packOrder(userId, orderId, orderItemIds) {
  return orderAction(userId, orderId, "pack", orderItemIds, (account, ids, order) =>
    live(account, "/order/fulfill/pack", {
      method: "POST",
      params: { packReq: JSON.stringify({ pack_order_list: [{ order_id: order.orderId, order_item_list: ids }], delivery_type: "dropship", shipping_allocate_type: "TFS" }) },
    }), "packed");
}

// /order/rts — marks packed items ready to ship.
export function readyToShip(userId, orderId, orderItemIds) {
  return orderAction(userId, orderId, "rts", orderItemIds, (account, ids) =>
    live(account, "/order/rts", { method: "POST", params: { order_item_ids: JSON.stringify(ids.map(Number)), delivery_type: "dropship" } }), "ready_to_ship");
}

// /order/cancel — one item per call on Daraz.
export function cancelOrder(userId, orderId, orderItemIds, reasonId) {
  if (!CANCEL_REASONS.some((r) => r.id === reasonId)) throw new DarazServiceError(400, "invalid_reason", "Choose a cancellation reason.");
  return orderAction(userId, orderId, "cancel", orderItemIds, async (account, ids) => {
    for (const id of ids) await live(account, "/order/cancel", { method: "POST", params: { order_item_id: id, reason_id: reasonId } });
  }, "canceled");
}

// ── Connection summary (Integrations card) ───────────────────────────────
export async function connectionStatus(userId) {
  const account = await getAccount(userId, { required: false });
  if (!account) return { connected: false, mode: isMockMode() ? "mock" : "live" };
  const [products, orders, lastLog] = await Promise.all([
    DarazProduct.countDocuments({ user: userId, darazAccount: account._id }),
    DarazOrder.countDocuments({ user: userId, darazAccount: account._id }),
    SyncLog.findOne({ user: userId, darazAccount: account._id }).sort({ startedAt: -1 }).select("status error startedAt type").lean(),
  ]);
  return {
    connected: true,
    mode: isMockMode() ? "mock" : "live",
    account: {
      shopName: account.shopName || null,
      sellerId: account.isMock ? null : account.sellerId,
      status: account.status,
      isMock: Boolean(account.isMock),
      lastSyncedAt: account.lastSyncedAt || null,
      lastError: account.lastError || null,
      connectedAt: account.createdAt || null,
    },
    counts: { products, orders },
    lastSync: lastLog ? { status: lastLog.status, type: lastLog.type, at: lastLog.startedAt, error: lastLog.error || null } : null,
  };
}

// Disconnect: removes the shop and everything synced from it.
export async function disconnect(userId) {
  await connectDB();
  const accounts = await DarazAccount.find({ user: userId }).select("_id").lean();
  const ids = accounts.map((a) => a._id);
  const filter = { user: userId, darazAccount: { $in: ids } };
  const [products, orders, logs] = await Promise.all([DarazProduct.deleteMany(filter), DarazOrder.deleteMany(filter), SyncLog.deleteMany(filter)]);
  const removed = await DarazAccount.deleteMany({ user: userId, _id: { $in: ids } });
  return { accounts: removed.deletedCount, products: products.deletedCount, orders: orders.deletedCount, syncLogs: logs.deletedCount };
}
