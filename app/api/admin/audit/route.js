import { adminRoute } from "@/lib/admin/route";
import { listAudit } from "@/lib/admin/audit";
import { parsePaging } from "@/lib/admin/validate";

// Read-only: the audit log has no write, edit or delete route.
export const GET = adminRoute(
  async (req) => listAudit(parsePaging(req.nextUrl.searchParams, { defaultLimit: 50 })),
  { name: "audit" },
);
