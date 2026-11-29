import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/requireAdmin";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { logError } from "@/lib/observability/log";
import { AdminInputError } from "@/lib/admin/validate";
import { AdminActionError } from "@/lib/admin/users";

// Per admin, per minute.
export const ADMIN_RATE_LIMITS = { read: 120, write: 20 };

const PRIVATE_HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

function json(body, status = 200, extraHeaders = {}) {
  return NextResponse.json(body, { status, headers: { ...PRIVATE_HEADERS, ...extraHeaders } });
}

// Wraps every /api/admin/* handler: admin check (role read from the
// database), rate limit, input validation errors and safe error responses.
// handler(req, { admin, ip, params }) returns a plain object (sent as JSON).
export function adminRoute(handler, { kind = "read", name }) {
  return async function route(req, context = {}) {
    try {
      const { admin, response } = await requireAdmin(req);
      if (response) {
        for (const [k, v] of Object.entries(PRIVATE_HEADERS)) response.headers.set(k, v);
        return response;
      }

      const limit = await checkRateLimit(`admin:${kind}:${admin._id}`, { limit: ADMIN_RATE_LIMITS[kind], windowSeconds: 60 });
      if (!limit.allowed) {
        return json({ success: false, code: "rate_limited", message: "Too many requests. Please slow down." }, 429, {
          "Retry-After": String(limit.retryAfter),
        });
      }

      const params = context.params ? await context.params : {};
      const result = await handler(req, { admin, ip: getClientIp(req), params });
      if (result === null) return json({ success: false, code: "not_found", message: "Not found." }, 404);
      return json({ success: true, ...result });
    } catch (error) {
      if (error instanceof AdminInputError) {
        return json({ success: false, code: "invalid_input", field: error.field, message: error.message }, 400);
      }
      if (error instanceof AdminActionError) {
        return json({ success: false, code: error.code, message: error.message }, error.status);
      }
      logError(req, `admin_${name}_failed`, error, { message: false });
      return json({ success: false, code: "server_error", message: "Something went wrong." }, 500);
    }
  };
}

export async function readJson(req) {
  try {
    const body = await req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body : {};
  } catch {
    return {};
  }
}
