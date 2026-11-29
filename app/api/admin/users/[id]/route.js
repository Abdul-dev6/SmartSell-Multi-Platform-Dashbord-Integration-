import { adminRoute } from "@/lib/admin/route";
import { getUserDetail } from "@/lib/admin/users";
import { parseObjectId } from "@/lib/admin/validate";

// Account metadata and connection health. Every view is audit-logged.
export const GET = adminRoute(
  async (req, { admin, ip, params }) => {
    const user = await getUserDetail(parseObjectId(params.id), { admin, ip });
    return user ? { user } : null;
  },
  { name: "user_detail" },
);
