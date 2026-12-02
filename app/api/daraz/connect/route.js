import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { GetCurrentUser } from "@/lib/auth/GetCurrentUser";
import { isMockMode, liveConfig, DarazConfigError } from "@/lib/daraz/config";
import { DARAZ_STATE_COOKIE } from "@/lib/daraz/oauthState";
import { connectMockShop } from "@/lib/daraz/mock/seed";
import { isEncryptionConfigured } from "@/lib/security/secrets";
import { logError } from "@/lib/observability/log";

const INTEGRATIONS = "/dashboard/ecommerce/integration";

const back = (req, params) => {
  const url = new URL(INTEGRATIONS, req.url);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return NextResponse.redirect(url);
};

// Step 1 of Daraz OAuth (see lib/daraz/tokens.js).
// LIVE: a random `state` is stored in a short-lived httpOnly cookie and sent
// to Daraz; the callback only accepts a reply carrying the same state, so a
// stranger can't attach their Daraz shop to this user's session (CSRF).
// MOCK: creates the demo shop straight away.
export async function GET(req) {
  try {
    const user = await GetCurrentUser(req);
    if (!user) {
      const login = new URL("/Login", req.url);
      login.searchParams.set("next", INTEGRATIONS);
      return NextResponse.redirect(login);
    }
    if (isMockMode()) {
      await connectMockShop(user._id);
      return back(req, { daraz: "connected" });
    }
    const config = liveConfig();
    if (!isEncryptionConfigured()) throw new DarazConfigError("TOKEN_ENCRYPTION_KEY is not configured");

    const state = crypto.randomBytes(24).toString("base64url");
    const store = await cookies();
    store.set(DARAZ_STATE_COOKIE, `${state}.${user._id}`, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 10 * 60,
      path: "/api/daraz/callback",
    });
    const authorize = new URL(config.authUrl);
    authorize.searchParams.set("response_type", "code");
    authorize.searchParams.set("force_auth", "true");
    authorize.searchParams.set("client_id", config.appKey);
    authorize.searchParams.set("redirect_uri", config.redirectUri);
    authorize.searchParams.set("state", state);
    return NextResponse.redirect(authorize);
  } catch (error) {
    if (error instanceof DarazConfigError) {
      logError(req, "daraz_connect_not_configured", null);
      return back(req, { daraz: "error", reason: "not_configured" });
    }
    logError(req, "daraz_connect_failed", error, { message: false });
    return back(req, { daraz: "error", reason: "connect_failed" });
  }
}
