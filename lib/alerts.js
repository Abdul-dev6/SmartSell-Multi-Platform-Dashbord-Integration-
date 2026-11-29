import Product from "@/models/Product";
import Inventory from "@/models/Inventory";
import Shopifystore from "@/models/ShopifyStore";
import { notify } from "@/lib/notifications";
import { LOW_STOCK_THRESHOLD } from "@/components/dashboard/shared/catalogFilters";

// Smart notifications, raised from live Shopify webhooks only (never from a
// full sync, which would flood the bell with old orders and stock levels).
// Messages never include customer data.

const money = (amount, currency) => {
  const n = Number(amount);
  if (!Number.isFinite(n)) return "";
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD" }).format(n);
  } catch {
    return n.toFixed(2);
  }
};

// A new order arrived (orders/create, first time stored).
export async function alertNewOrder(store, payload) {
  const items = (payload?.line_items || []).reduce((n, line) => n + (Number(line.quantity) || 0), 0);
  const name = payload?.name || (payload?.order_number ? `#${payload.order_number}` : "New order");
  const total = money(payload?.current_total_price ?? payload?.total_price, payload?.currency);
  await notify(store.user, "info", `New order ${name}`, [total, items ? `${items} item${items === 1 ? "" : "s"}` : null].filter(Boolean).join(" · "));
}

// Stock before an inventory_levels webhook is applied (null when unknown).
export async function stockBefore(store, payload) {
  const level = await Inventory.findOne({
    shopifyStore: store._id,
    inventoryItemId: String(payload?.inventory_item_id),
    locationId: String(payload?.location_id),
  })
    .select("available")
    .lean();
  return typeof level?.available === "number" ? level.available : null;
}

// Alerts once when a level crosses into low stock or out of stock (not on
// every update while it stays low).
export function stockAlertKind(before, after, threshold = LOW_STOCK_THRESHOLD) {
  if (typeof after !== "number") return null;
  const band = (n) => (typeof n !== "number" ? "unknown" : n <= 0 ? "out" : n <= threshold ? "low" : "ok");
  const now = band(after);
  if (now === "ok" || now === band(before)) return null;
  if (now === "low" && band(before) === "out") return null; // restocked a little: not worse
  return now;
}

export async function alertStockChange(store, payload, before) {
  const after = typeof payload?.available === "number" ? payload.available : null;
  const kind = stockAlertKind(before, after);
  if (!kind) return;

  const itemId = String(payload.inventory_item_id);
  const [product, storeDoc] = await Promise.all([
    Product.findOne({ shopifyStore: store._id, "variants.inventoryItemId": itemId }).select("title variants").lean(),
    Shopifystore.findById(store._id).select("locations").lean(),
  ]);
  const variant = product?.variants?.find((v) => v.inventoryItemId === itemId);
  const label = product ? `${product.title}${variant?.title && variant.title !== "Default Title" ? ` (${variant.title})` : ""}` : "A product";
  const location = storeDoc?.locations?.find((l) => String(l.id) === String(payload.location_id))?.name;
  const where = location ? ` at ${location}` : "";
  if (kind === "out") {
    await notify(store.user, "error", `Out of stock: ${label}`, `No units left${where}.`);
  } else {
    await notify(store.user, "info", `Low stock: ${label}`, `${after} left${where} (alert at ${LOW_STOCK_THRESHOLD} or fewer).`);
  }
}
