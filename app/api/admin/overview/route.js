import { adminRoute } from "@/lib/admin/route";
import { getOverview } from "@/lib/admin/overview";

export const GET = adminRoute(async () => ({ overview: await getOverview() }), { name: "overview" });
