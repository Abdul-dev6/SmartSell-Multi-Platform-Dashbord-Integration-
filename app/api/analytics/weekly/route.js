import { analyticsRoute, AnalyticsInputError } from "@/lib/analytics/route";
import { getWeeklySales } from "@/lib/analytics/insights";

// ?weeks=4..52 (default 12): weekly revenue and orders, Shopify + Amazon.
export const GET = analyticsRoute("weekly", (user, stores, req) => {
  const raw = req.nextUrl.searchParams.get("weeks");
  const weeks = raw === null ? 12 : Number(raw);
  if (!Number.isInteger(weeks) || weeks < 4 || weeks > 52) throw new AnalyticsInputError("weeks must be between 4 and 52.");
  return getWeeklySales(user._id, stores, { weeks });
});
