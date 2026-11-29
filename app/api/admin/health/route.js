import { adminRoute } from "@/lib/admin/route";
import { listRecentErrors } from "@/lib/admin/health";
import { parsePaging } from "@/lib/admin/validate";

export const GET = adminRoute(
  async (req) => listRecentErrors(parsePaging(req.nextUrl.searchParams, { defaultLimit: 50 })),
  { name: "health" },
);
