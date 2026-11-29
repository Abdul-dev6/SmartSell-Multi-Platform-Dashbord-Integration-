import { analyticsRoute, AnalyticsInputError } from "@/lib/analytics/route";
import { getProductPerformance, PERFORMANCE_PERIODS } from "@/lib/analytics/insights";

// ?days=7|30|90|365 (default 30): units, revenue and orders per product.
export const GET = analyticsRoute("products", (user, stores, req) => {
  const raw = req.nextUrl.searchParams.get("days");
  const days = raw === null ? 30 : Number(raw);
  if (!PERFORMANCE_PERIODS.includes(days)) throw new AnalyticsInputError(`days must be one of ${PERFORMANCE_PERIODS.join(", ")}.`);
  return getProductPerformance(user._id, stores, { days });
});
