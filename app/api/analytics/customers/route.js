import { analyticsRoute } from "@/lib/analytics/route";
import { getCustomerInsights } from "@/lib/analytics/insights";

// Customer insights from Shopify orders (Amazon orders carry no buyer data).
export const GET = analyticsRoute("customers", (user, stores) => getCustomerInsights(user._id, stores));
