import crypto from "node:crypto";

// Daraz (Lazada Open Platform, "LOP") request signature.
//
// Every API call carries a `sign` parameter that proves it was made by the
// holder of the app secret and that no parameter was changed on the way:
//
//   1. Take all request parameters (system ones like app_key, timestamp,
//      sign_method, access_token, and the API's own ones like payload),
//      except `sign` itself and empty values.
//   2. Sort them by key, A → Z (plain string order).
//   3. Build one string: the API path, then each key immediately followed by
//      its value, with no separators:
//        "/products/get" + "app_key" + "506662" + "limit" + "100" + …
//   4. HMAC-SHA256 that string with the app secret as the key.
//   5. Hex-encode the digest in UPPERCASE.
//
// Daraz rebuilds the same string on its side; if the signatures differ the
// call is rejected (IncompleteSignature).
export function signRequest(apiPath, params, appSecret) {
  if (!appSecret) throw new Error("Daraz app secret is not configured");
  const base = Object.keys(params)
    .filter((key) => key !== "sign" && params[key] !== undefined && params[key] !== null && params[key] !== "")
    .sort()
    .reduce((text, key) => text + key + String(params[key]), apiPath);
  return crypto.createHmac("sha256", appSecret).update(base, "utf8").digest("hex").toUpperCase();
}

// Webhook (push message) signature: Daraz sends
//   Authorization: HEX( HMAC-SHA256( appKey + rawBody, appSecret ) )
// Compared in constant time so the comparison doesn't leak how many
// characters matched.
export function verifyWebhookSignature(rawBody, header, { appKey, appSecret }) {
  if (!header || !appKey || !appSecret) return false;
  const expected = crypto.createHmac("sha256", appSecret).update(appKey + rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected.toLowerCase(), "utf8");
  const b = Buffer.from(String(header).trim().toLowerCase(), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
