import { darazRoute, itemIdSchema, parse, productUpdateSchema, readBody, removeSchema } from "@/lib/daraz/http";
import { getProduct, removeProduct, updateProduct } from "@/lib/daraz/service";

// One product of the signed-in seller's shop (another seller's answers 404).
export const GET = darazRoute(async (req, { user, params }) => ({ product: await getProduct(user._id, parse(itemIdSchema, params.itemId)) }), { name: "product_get" });

export const PATCH = darazRoute(
  async (req, { user, params }) => ({
    product: await updateProduct(user._id, parse(itemIdSchema, params.itemId), parse(productUpdateSchema, await readBody(req))),
  }),
  { name: "product_update", write: true },
);

// Body (optional): { sellerSkus: [...] } removes only those variants.
export const DELETE = darazRoute(
  async (req, { user, params }) => removeProduct(user._id, parse(itemIdSchema, params.itemId), parse(removeSchema, await readBody(req)).sellerSkus),
  { name: "product_remove", write: true },
);
