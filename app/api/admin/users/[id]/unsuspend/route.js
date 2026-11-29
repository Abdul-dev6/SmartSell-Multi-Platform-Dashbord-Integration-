import { adminRoute, readJson } from "@/lib/admin/route";
import { unsuspendUser } from "@/lib/admin/users";
import { parseObjectId, parseReason } from "@/lib/admin/validate";

// { reason } (3–500 characters, required).
export const POST = adminRoute(
  async (req, { admin, ip, params }) => {
    const id = parseObjectId(params.id);
    const { reason } = await readJson(req);
    return { user: await unsuspendUser(id, { admin, reason: parseReason(reason), ip }) };
  },
  { kind: "write", name: "user_unsuspend" },
);
