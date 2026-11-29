// "Add once, publish to both": fills the Amazon listing form from a Shopify
// product (GET /api/products/[id]). The seller still picks the Amazon
// product type and fills Amazon-only fields before anything is sent.

const stripHtml = (html) =>
  String(html || "")
    .replace(/<\s*(br|\/p|\/li|\/div)\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export function amazonPrefillFromProduct(product) {
  if (!product) return {};
  const barcode = String(product.barcode || "").trim();
  const identifier = /^\d{12}$/.test(barcode) ? { identifierType: "upc", identifierValue: barcode } : /^\d{13}$/.test(barcode) ? { identifierType: "ean", identifierValue: barcode } : {};
  return {
    sku: String(product.sku || "").trim().slice(0, 40),
    title: String(product.title || "").slice(0, 200),
    brand: product.vendor || "",
    manufacturer: product.vendor || "",
    description: stripHtml(product.description).slice(0, 2000),
    images: (product.images || [])
      .map((i) => i.url)
      .filter((url) => typeof url === "string" && url.startsWith("https://"))
      .slice(0, 9)
      .join("\n"),
    price: product.price === "" || product.price === null || product.price === undefined ? "" : String(product.price),
    ...identifier,
  };
}
