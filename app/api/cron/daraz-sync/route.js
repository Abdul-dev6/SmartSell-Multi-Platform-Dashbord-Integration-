import { NextResponse } from "next/server";
import { safeEqual } from "@/lib/shopify/oauth";
import { syncAllAccounts } from "@/lib/daraz/sync";
import { logError } from "@/lib/observability/log";

export const maxDuration = 60;

// Vercel Cron: syncs every active Daraz shop (products + orders). Vercel sends
// "Authorization: Bearer <CRON_SECRET>"; anything else is refused.
export async function GET(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  if (!safeEqual(req.headers.get("authorization") || "", `Bearer ${secret}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json({ success: true, ...(await syncAllAccounts({ deadline: Date.now() + 50000 })) });
  } catch (error) {
    logError(req, "daraz_cron_failed", error, { message: false });
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
