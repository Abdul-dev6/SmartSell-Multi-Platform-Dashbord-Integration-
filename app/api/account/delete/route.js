import { NextResponse } from "next/server";
import { auth } from "@/auth";
import User from "@/models/User";
import { requireUser } from "@/lib/auth/GetCurrentUser";
import { normalizeEmail, readJsonBody } from "@/lib/auth/credentials";
import { signedOutResponse } from "@/lib/auth/signOut";
import { checkRateLimit, getClientIp, rateLimitedResponse } from "@/lib/rateLimit";
import { verifyReauth } from "@/lib/account/reauth";
import { deleteUserAccount } from "@/lib/account/deleteUserAccount";
import { writeAudit } from "@/lib/admin/audit";
import { logError } from "@/lib/observability/log";

const fail = (status, code, message) => NextResponse.json({ success: false, code, message }, { status });

// The signed-in seller permanently deletes their own account. Body:
// { email (typed to confirm), password (password accounts) }. Google/GitHub
// accounts re-authenticate with their provider first. Always acts on the
// session's own account: any id in the body is ignored.
export async function POST(req) {
  try {
    const { user, response } = await requireUser(req);
    if (response) return response;

    const limit = await checkRateLimit(`account-delete:${user._id}`, { limit: 5, windowSeconds: 15 * 60 });
    if (!limit.allowed) return rateLimitedResponse(NextResponse, limit.retryAfter);

    if (await User.exists({ _id: user._id, role: "admin" })) {
      return fail(403, "admin_must_remove_role", "Admins can't delete their account here. Remove your admin role first (scripts/set-admin.js --remove).");
    }

    const body = (await readJsonBody(req)) || {};
    if (!body.email || normalizeEmail(body.email) !== user.email) {
      return fail(400, "email_mismatch", "Type your account's email address exactly to confirm.");
    }

    const reauth = await verifyReauth(user, { password: body.password, getSocialSession: () => auth() });
    if (!reauth.ok) return fail(401, reauth.code, reauth.message);

    const result = await deleteUserAccount(user._id);
    // Recorded by id only. The account is already gone, so a failure to write
    // the entry is logged rather than reported to the (deleted) user.
    await writeAudit({ actor: "self", action: "user.delete", target: user._id, ip: getClientIp(req), revoke: result.revoke || undefined }).catch((error) =>
      logError(req, "self_delete_audit_failed", error, { message: false }),
    );

    return signedOutResponse({ success: true, redirectTo: "/account-deleted" });
  } catch (error) {
    logError(req, "account_self_delete_failed", error, { message: false });
    return fail(500, "server_error", "Your account could not be deleted. Please try again.");
  }
}
