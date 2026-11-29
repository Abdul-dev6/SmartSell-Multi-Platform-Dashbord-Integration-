import { adminRoute, readJson } from "@/lib/admin/route";
import { adminDeleteUser, getUserDetail } from "@/lib/admin/users";
import { parseConfirmEmail, parseObjectId, parseReason } from "@/lib/admin/validate";

// Account metadata and connection health. Every view is audit-logged.
export const GET = adminRoute(
  async (req, { admin, ip, params }) => {
    const user = await getUserDetail(parseObjectId(params.id), { admin, ip });
    return user ? { user } : null;
  },
  { name: "user_detail" },
);

// Permanently deletes the user. Body: { email (typed to confirm), reason (3–500) }.
export const DELETE = adminRoute(
  async (req, { admin, ip, params }) => {
    const id = parseObjectId(params.id);
    const body = await readJson(req);
    const email = parseConfirmEmail(body.email);
    const reason = parseReason(body.reason);
    return { user: await adminDeleteUser(id, { admin, email, reason, ip }) };
  },
  { kind: "write", name: "user_delete" },
);
