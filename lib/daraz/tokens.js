import DarazAccount from "@/models/DarazAccount";
import { darazRequest, DarazApiError, TOKEN_ERROR_CODES } from "@/lib/daraz/client";
import { decryptSecret, encryptSecret } from "@/lib/security/secrets";

// Daraz OAuth tokens.
//
// OAuth flow (authorization code):
//   1. /api/daraz/connect sends the seller to Daraz's authorize page with our
//      app key (client_id), redirect_uri and a random `state`.
//   2. The seller logs in to Daraz and approves SmartSell.
//   3. Daraz redirects back to /api/daraz/callback?code=…&state=…
//   4. exchangeCode() trades the one-time code for an access token (used on
//      every API call, short-lived) and a refresh token (used to get a new
//      access token without the seller logging in again).
//   5. saveTokens() stores both, encrypted, on the seller's DarazAccount.
//   6. getValidAccessToken() refreshes the access token shortly before it
//      expires; when the refresh token itself has expired, the seller must
//      connect again.

export class DarazReconnectRequiredError extends Error {
  constructor(message = "Your Daraz authorization has expired. Reconnect Daraz on the Integrations page.") {
    super(message);
    this.name = "DarazReconnectRequiredError";
    this.code = "reconnect_required";
  }
}

const REFRESH_MARGIN_MS = 5 * 60 * 1000;

// Steps 3–4: one-time code → tokens (POST /auth/token/create).
export async function exchangeCode(code) {
  const body = await darazRequest("/auth/token/create", { params: { code }, method: "POST" });
  return body;
}

// The seller identity in a token response: country_user_info lists the
// seller per country; SmartSell uses the first (Pakistan for daraz.pk).
export function sellerFromTokenResponse(data) {
  const info = Array.isArray(data?.country_user_info) ? data.country_user_info[0] : null;
  const sellerId = info?.seller_id || info?.user_id;
  if (!sellerId) throw new DarazApiError({ code: "NoSellerInfo", message: "Daraz did not return a seller for this login." });
  return {
    sellerId: String(sellerId),
    shortCode: info?.short_code ? String(info.short_code) : undefined,
    country: String(info?.country || data?.country || "PK").toUpperCase().slice(0, 4),
    account: data?.account ? String(data.account).slice(0, 200) : undefined,
  };
}

const expiry = (seconds, now) => (Number(seconds) > 0 ? new Date(now + Number(seconds) * 1000) : undefined);

// Step 5: stores the tokens (encrypted) on the user's account for this seller.
// A Daraz seller can be linked to one SmartSell user only.
export async function saveTokens(userId, data, { now = Date.now() } = {}) {
  const seller = sellerFromTokenResponse(data);
  const other = await DarazAccount.exists({ sellerId: seller.sellerId, isMock: false, user: { $ne: userId } });
  if (other) {
    throw new DarazApiError({ code: "SellerLinkedElsewhere", message: "This Daraz shop is already connected to another SmartSell account." });
  }
  return DarazAccount.findOneAndUpdate(
    { user: userId, sellerId: seller.sellerId },
    {
      $set: {
        ...seller,
        accessToken: encryptSecret(data.access_token),
        refreshToken: encryptSecret(data.refresh_token),
        accessTokenExpiresAt: expiry(data.expires_in, now),
        refreshTokenExpiresAt: expiry(data.refresh_expires_in, now),
        status: "active",
        isMock: false,
        lastError: null,
      },
    },
    { upsert: true, returnDocument: "after" },
  );
}

// Step 6: a usable access token for API calls, refreshed when it expires
// within 5 minutes. Throws DarazReconnectRequiredError when the seller must
// connect again (the account is marked "expired").
export async function getValidAccessToken(account, { now = Date.now() } = {}) {
  const doc = await DarazAccount.findOne({ _id: account._id, user: account.user }).select("+accessToken +refreshToken");
  if (!doc || doc.status !== "active") throw new DarazReconnectRequiredError();

  if (doc.accessToken && doc.accessTokenExpiresAt && doc.accessTokenExpiresAt.getTime() - now > REFRESH_MARGIN_MS) {
    return decryptSecret(doc.accessToken);
  }

  const markExpired = async () => {
    await DarazAccount.updateOne({ _id: doc._id }, { $set: { status: "expired", lastError: "Authorization expired" } });
    throw new DarazReconnectRequiredError();
  };
  if (!doc.refreshToken || (doc.refreshTokenExpiresAt && doc.refreshTokenExpiresAt.getTime() <= now)) return markExpired();

  let body;
  try {
    body = await darazRequest("/auth/token/refresh", { params: { refresh_token: decryptSecret(doc.refreshToken) }, method: "POST" });
  } catch (error) {
    if (error instanceof DarazApiError && TOKEN_ERROR_CODES.has(error.code)) return markExpired();
    throw error;
  }
  await DarazAccount.updateOne(
    { _id: doc._id },
    {
      $set: {
        accessToken: encryptSecret(body.access_token),
        refreshToken: encryptSecret(body.refresh_token || decryptSecret(doc.refreshToken)),
        accessTokenExpiresAt: expiry(body.expires_in, now),
        ...(body.refresh_expires_in ? { refreshTokenExpiresAt: expiry(body.refresh_expires_in, now) } : {}),
      },
    },
  );
  return body.access_token;
}
