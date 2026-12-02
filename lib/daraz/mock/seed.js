import DarazAccount from "@/models/DarazAccount";
import DarazProduct from "@/models/DarazProduct";
import DarazOrder from "@/models/DarazOrder";
import sellerGet from "@/lib/daraz/mock/seller-get.json";
import productsGet from "@/lib/daraz/mock/products-get.json";
import ordersGet from "@/lib/daraz/mock/orders-get.json";
import orderItemsGet from "@/lib/daraz/mock/order-items-get.json";
import { mapOrder, mapProduct } from "@/lib/daraz/mappers";

// Mock mode (DARAZ_MODE=mock): a demo shop built from fixtures that have the
// same shape as real Daraz responses (/seller/get, /products/get,
// /orders/get, /order/items/get), mapped with the same code live sync uses.
// order-items-get.json holds each order's items keyed by order_id.

export const MOCK_SELLER = sellerGet.data;

// Order dates in the fixtures are moved so the newest order is "today",
// keeping the demo's charts and filters meaningful whenever it is shown.
function shiftDates(docs, now) {
  const newest = Math.max(...docs.map((d) => d.createdAtDaraz?.getTime() || 0));
  const shift = now.getTime() - newest - 2 * 3600000;
  return docs.map((d) => ({
    ...d,
    createdAtDaraz: d.createdAtDaraz ? new Date(d.createdAtDaraz.getTime() + shift) : d.createdAtDaraz,
    updatedAtDaraz: d.updatedAtDaraz ? new Date(d.updatedAtDaraz.getTime() + shift) : d.updatedAtDaraz,
  }));
}

// Creates (or reuses) the user's mock shop and seeds its products and orders
// the first time. Idempotent: connecting again does not duplicate anything.
export async function connectMockShop(userId, { now = new Date() } = {}) {
  const sellerId = `MOCK-${userId}`;
  const account = await DarazAccount.findOneAndUpdate(
    { user: userId, sellerId },
    {
      $set: { status: "active", isMock: true, shopName: MOCK_SELLER.name, lastError: null },
      $setOnInsert: { shortCode: MOCK_SELLER.short_code, country: "PK", account: "demo-seller@smartsell.mock" },
    },
    { upsert: true, returnDocument: "after" },
  );

  if (!(await DarazProduct.exists({ darazAccount: account._id }))) {
    await DarazProduct.bulkWrite(
      productsGet.data.products.map((p) => {
        const doc = mapProduct(p);
        return {
          updateOne: {
            filter: { darazAccount: account._id, itemId: doc.itemId },
            update: { $setOnInsert: { ...doc, user: userId, darazAccount: account._id, isMock: true } },
            upsert: true,
          },
        };
      }),
    );
  }
  if (!(await DarazOrder.exists({ darazAccount: account._id }))) {
    const docs = shiftDates(
      ordersGet.data.orders.map((o) => mapOrder(o, orderItemsGet.data[String(o.order_id)] || [])),
      now,
    );
    await DarazOrder.bulkWrite(
      docs.map((doc) => ({
        updateOne: {
          filter: { darazAccount: account._id, orderId: doc.orderId },
          update: { $setOnInsert: { ...doc, user: userId, darazAccount: account._id, isMock: true } },
          upsert: true,
        },
      })),
    );
  }
  return account;
}
