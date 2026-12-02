import { liveConfig } from "@/lib/daraz/config";
import { signRequest } from "@/lib/daraz/sign";

// One Daraz API call, signed (see sign.js). Used only on the server: the app
// secret and access tokens never reach the browser.

export class DarazApiError extends Error {
  constructor({ code, message, requestId, status = null, type = null }) {
    super(message || `Daraz request failed (${code})`);
    this.name = "DarazApiError";
    this.code = String(code ?? "unknown");
    this.requestId = requestId || null;
    this.status = status;
    this.type = type;
  }
}

// Codes Daraz uses for throttling, and "the token is no longer valid".
const RATE_LIMIT_CODES = new Set(["ApiCallLimit", "AppCallLimit", "SellerCallLimit", "ServiceTimeout", "InternalError"]);
export const TOKEN_ERROR_CODES = new Set(["IllegalAccessToken", "InvalidAccessToken", "AccessTokenExpired", "IllegalRefreshToken", "InvalidRefreshToken", "RefreshTokenExpired"]);

const MAX_TRIES = 3;
const TIMEOUT_MS = 15000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// darazRequest("/products/get", { params: { limit: 100 }, accessToken })
//   - adds app_key, timestamp (ms), sign_method=sha256, access_token, sign
//   - GET sends the parameters in the query string; POST sends them as
//     application/x-www-form-urlencoded (Daraz signs them the same way)
//   - Daraz answers HTTP 200 even for errors: a body whose `code` is not "0"
//     becomes a DarazApiError with Daraz's code, message and request_id
//   - network errors and rate limits are retried with exponential backoff
//     (up to 3 tries in total); other errors are not retried
// Returns the parsed response body (its `data` holds the result).
export async function darazRequest(apiPath, { params = {}, accessToken, method = "GET", retryDelayMs = 500 } = {}) {
  const config = liveConfig();
  const verb = method.toUpperCase();

  for (let attempt = 1; ; attempt += 1) {
    // A fresh timestamp (and so a fresh signature) on every attempt.
    const all = {
      ...Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)])),
      app_key: config.appKey,
      timestamp: String(Date.now()),
      sign_method: "sha256",
      ...(accessToken ? { access_token: accessToken } : {}),
    };
    all.sign = signRequest(apiPath, all, config.appSecret);

    const url = new URL(config.apiBase + apiPath);
    const init = { method: verb, signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: "application/json" } };
    if (verb === "GET") {
      for (const [k, v] of Object.entries(all)) url.searchParams.set(k, v);
    } else {
      init.headers["Content-Type"] = "application/x-www-form-urlencoded;charset=utf-8";
      init.body = new URLSearchParams(all).toString();
    }

    let body;
    try {
      const response = await fetch(url, init);
      body = await response.json().catch(() => null);
      if (!body) throw new DarazApiError({ code: `HTTP_${response.status}`, message: `Daraz returned HTTP ${response.status}`, status: response.status });
      if (response.status === 429) throw new DarazApiError({ code: "ApiCallLimit", message: "Daraz rate limit", status: 429 });
    } catch (error) {
      const retriable = !(error instanceof DarazApiError) || RATE_LIMIT_CODES.has(error.code) || error.status >= 500;
      if (retriable && attempt < MAX_TRIES) {
        await sleep(retryDelayMs * 2 ** (attempt - 1));
        continue;
      }
      if (error instanceof DarazApiError) throw error;
      throw new DarazApiError({ code: "NetworkError", message: "Could not reach Daraz. Try again shortly." });
    }

    if (body.code !== undefined && String(body.code) !== "0") {
      const error = new DarazApiError({ code: body.code, message: body.message, requestId: body.request_id, type: body.type });
      if (RATE_LIMIT_CODES.has(error.code) && attempt < MAX_TRIES) {
        await sleep(retryDelayMs * 2 ** (attempt - 1));
        continue;
      }
      throw error;
    }
    return body;
  }
}
