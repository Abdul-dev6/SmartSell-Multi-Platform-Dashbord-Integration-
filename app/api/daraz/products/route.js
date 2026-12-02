import { darazRoute, listProductsSchema, parse, productSchema, queryObject, readBody } from "@/lib/daraz/http";
import { createProduct, listProducts } from "@/lib/daraz/service";

// GET ?search= &status= &page= &limit=
// POST { name, category, brand, description, images[], skus[], packageInfo }
export const GET = darazRoute(async (req, { user }) => listProducts(user._id, parse(listProductsSchema, queryObject(req))), { name: "products_list" });

export const POST = darazRoute(
  async (req, { user }) => ({ product: await createProduct(user._id, parse(productSchema, await readBody(req))) }),
  { name: "product_create", write: true },
);
