import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { GetCurrentUser } from "@/lib/auth/GetCurrentUser";
import { exchangeCode, saveTokens } from "@/lib/daraz/tokens";
import { DarazApiError } from "@/lib/daraz/client";
import { syncAccount } from "@/lib/daraz/sync";
import { DARAZ_STATE_COOKIE, DARAZ_STATE_COOKIE_PATH, stateMatches } from "@/lib/daraz/oauthState";
import { logError } from "@/lib/observability/log";

const back = (req, params) => {
  const url = new URL("/dashboard/ecommerce/integration", req.url);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return NextResponse.redirect(url);
};

// Steps 3–5 of Daraz OAuth: Daraz sends the seller back here with ?code and
// ?state. The state must match the cookie set by /api/daraz/connect (the
// cookie is deleted first, so it can't be used twice) and belong to the same
// signed-in user; then the one-time code is exchanged for tokens, which are
// stored encrypted, and a first sync runs.
export async function GET(req) {
  const params = req.nextUrl.searchParams;
  const store = await cookies();
  const saved = store.get(DARAZ_STATE_COOKIE)?.value || "";
  store.delete({ name: DARAZ_STATE_COOKIE, path: DARAZ_STATE_COOKIE_PATH });
  try {
    const user = await GetCurrentUser(req);
    if (!user) return back(req, { daraz: "error", reason: "sign_in_required" });
    if (!stateMatches(saved, params.get("state"), user._id)) return back(req, { daraz: "error", reason: "invalid_state" });
    if (params.get("error")) return back(req, { daraz: "error", reason: "denied" });
    const code = params.get("code");
    if (!code || code.length > 512) return back(req, { daraz: "error", reason: "missing_code" });

    const tokens = await exchangeCode(code);
    const account = await saveTokens(user._id, tokens);
    // First import (best effort: the cron and "Sync now" retry it).
    await syncAccount(account.toObject()).catch((error) => logError(req, "daraz_first_sync_failed", error, { message: false }));
    return back(req, { daraz: "connected" });
  } catch (error) {
    if (error instanceof DarazApiError) {
      logError(req, "daraz_callback_rejected", null, { code: error.code, requestId: error.requestId });
      return back(req, { daraz: "error", reason: error.code === "SellerLinkedElsewhere" ? "linked_elsewhere" : "token_exchange_failed" });
    }
    logError(req, "daraz_callback_failed", error, { message: false });
    return back(req, { daraz: "error", reason: "callback_failed" });
  }
}
