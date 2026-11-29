import { analyticsRoute } from "@/lib/analytics/route";
import { getHealthScore } from "@/lib/analytics/insights";

// Business health score (0–100) with its four parts.
export const GET = analyticsRoute("health", (user, stores) => getHealthScore(user._id, stores));
