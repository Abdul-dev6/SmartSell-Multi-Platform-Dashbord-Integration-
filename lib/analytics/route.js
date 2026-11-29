import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/GetCurrentUser";
import { getActiveStores } from "@/lib/catalog";
import { logError } from "@/lib/observability/log";

export class AnalyticsInputError extends Error {}

// Shared by /api/analytics/*: the signed-in user's own data only.
// compute(user, stores, req) returns the `data` object.
export function analyticsRoute(name, compute) {
  return async function GET(req) {
    try {
      const { user, response } = await requireUser(req);
      if (response) return response;
      const stores = await getActiveStores(user._id);
      return NextResponse.json({ success: true, data: await compute(user, stores, req) });
    } catch (error) {
      if (error instanceof AnalyticsInputError) {
        return NextResponse.json({ success: false, message: error.message }, { status: 400 });
      }
      logError(req, `analytics_${name}_failed`, error, { message: false });
      return NextResponse.json({ success: false, message: "Could not load this report." }, { status: 500 });
    }
  };
}
