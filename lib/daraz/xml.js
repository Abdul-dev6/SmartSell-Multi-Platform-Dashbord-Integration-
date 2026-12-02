// Daraz product create/update/price-quantity calls take an XML document in
// the `payload` parameter, e.g. <Request><Product>…</Product></Request>.
// This builds it from plain objects and escapes every text value.

export function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const TAG_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

// { Request: { Product: { Attributes: { name: "Mug" } } } } →
// <Request><Product><Attributes><name>Mug</name></Attributes></Product></Request>
// Arrays repeat the tag: { Images: { Image: ["a", "b"] } } → <Images><Image>a</Image><Image>b</Image></Images>
// undefined / null / "" values are left out.
export function toXml(node) {
  return Object.entries(node)
    .map(([tag, value]) => {
      if (!TAG_RE.test(tag)) throw new Error(`Invalid XML tag: ${tag}`);
      if (value === undefined || value === null || value === "") return "";
      if (Array.isArray(value)) return value.map((item) => toXml({ [tag]: item })).join("");
      if (typeof value === "object") return `<${tag}>${toXml(value)}</${tag}>`;
      return `<${tag}>${escapeXml(value)}</${tag}>`;
    })
    .join("");
}
