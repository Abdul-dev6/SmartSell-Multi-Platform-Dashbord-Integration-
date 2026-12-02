// Daraz API responses → SmartSell records. Used by both live sync and the
// mock fixtures (which have the same shape as real responses).

// "3,499.00" or 3499 → 3499; anything else → null.
export function money(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

// Daraz dates: epoch milliseconds (as a string) or "2026-11-20 10:00:00 +0500".
export function darazDate(value) {
  if (value === null || value === undefined || value === "") return null;
  if (/^\d{12,14}$/.test(String(value))) return new Date(Number(value));
  const m = String(value).match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})$/);
  const date = new Date(m ? `${m[1]}T${m[2]}${m[3]}:${m[4]}` : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// One product from /products/get or /product/item/get.
export function mapProduct(p) {
  const attrs = p.attributes || {};
  return {
    itemId: String(p.item_id),
    name: attrs.name || "",
    category: p.primary_category !== undefined ? String(p.primary_category) : undefined,
    brand: attrs.brand || undefined,
    description: attrs.description || attrs.short_description || "",
    images: (p.images || []).filter(Boolean),
    skus: (p.skus || []).map((s) => ({
      sellerSku: String(s.SellerSku),
      skuId: s.SkuId !== undefined ? String(s.SkuId) : undefined,
      color: s.color_family || undefined,
      size: s.size || undefined,
      price: money(s.price),
      specialPrice: money(s.special_price),
      quantity: Number(s.quantity ?? s.Available ?? 0) || 0,
      status: s.Status || undefined,
    })),
    status: p.status || "active",
    updatedAtDaraz: darazDate(p.updated_time),
  };
}

// One order from /orders/get (+ its items from /order/items/get). Only the
// buyer's first name and the delivery city are kept.
export function mapOrder(o, items = []) {
  return {
    orderId: String(o.order_id),
    orderNumber: o.order_number !== undefined ? String(o.order_number) : undefined,
    status: Array.isArray(o.statuses) ? o.statuses[0] : o.status,
    customerName: o.customer_first_name ? String(o.customer_first_name).slice(0, 100) : undefined,
    city: o.address_shipping?.city || o.address_billing?.city || undefined,
    price: money(o.price),
    paymentMethod: o.payment_method || undefined,
    items: items.map(mapOrderItem),
    createdAtDaraz: darazDate(o.created_at),
    updatedAtDaraz: darazDate(o.updated_at),
  };
}

export function mapOrderItem(i) {
  return {
    orderItemId: String(i.order_item_id),
    name: i.name,
    sku: i.sku,
    quantity: 1, // Daraz lists one order item per unit
    price: money(i.paid_price ?? i.item_price),
    status: i.status,
  };
}
