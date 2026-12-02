import { darazRoute, itemIdSchema, json, parse, priceStockSchema, readBody } from "@/lib/daraz/http";
import { updatePriceStock } from "@/lib/daraz/service";

// { skus: [{ sellerSku, price?, specialPrice?, quantity? }] }
// Saved in SmartSell first, then sent to Daraz. If Daraz can't be reached the
// change is kept (pendingSync) and retried by the sync job: 202 Accepted.
export const PATCH = darazRoute(
  async (req, { user, params }) => {
    const { skus } = parse(priceStockSchema, await readBody(req));
    const result = await updatePriceStock(user._id, parse(itemIdSchema, params.itemId), skus);
    if (!result.synced) {
      return json(
        { success: true, pendingSync: true, message: `Saved. Daraz didn't accept it yet (${result.error}); it will be retried automatically.`, product: result.product },
        202,
      );
    }
    return { pendingSync: false, product: result.product };
  },
  { name: "price_stock", write: true },
);
