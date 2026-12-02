import { NextResponse } from "next/server";
import { isMockMode } from "@/lib/daraz/config";
import { verifyWebhookSignature } from "@/lib/daraz/sign";
import { applyOrderPush } from "@/lib/daraz/sync";
import { logError, logWarn } from "@/lib/observability/log";

const MAX_BODY = 256 * 1024;
const ok = (extra = {}) => NextResponse.json({ received: true, ...extra });

// Daraz push messages. The signature is checked on the raw body before
// anything is parsed: Authorization = HEX(HMAC-SHA256(appKey + rawBody, appSecret)).
// Order status pushes (message_type 0) update the order; other message types
// are acknowledged and ignored. Answers quickly with 200 once verified.
export async function POST(req) {
  if (isMockMode()) return NextResponse.json({ error: "webhooks_disabled_in_mock_mode" }, { status: 404 });
  const appKey = process.env.DARAZ_APP_KEY?.trim();
  const appSecret = process.env.DARAZ_APP_SECRET?.trim();
  if (!appKey || !appSecret) {
    logError(req, "daraz_webhook_not_configured", null);
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }
  const raw = await req.text();
  if (raw.length > MAX_BODY) return NextResponse.json({ error: "payload_too_large" }, { status: 413 });
  if (!verifyWebhookSignature(raw, req.headers.get("authorization"), { appKey, appSecret })) {
    logWarn(req, "daraz_webhook_bad_signature", null);
    return NextResponse.json({ error: "invalid_signature" }, { status: 401 });
  }
  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (Number(message?.message_type) !== 0) return ok({ ignored: "message_type" });
  try {
    return ok(await applyOrderPush(message));
  } catch (error) {
    logError(req, "daraz_webhook_failed", error, { message: false });
    // Acknowledged anyway: the next sync picks the change up.
    return ok({ applied: false });
  }
}
