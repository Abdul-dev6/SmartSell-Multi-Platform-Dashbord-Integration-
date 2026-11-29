import mongoose from "mongoose";
import { NextResponse } from "next/server";
import connectDB from "@/lib/mongodb";
import User, { isBlockedStatus } from "@/models/User";
import { SESSION_COOKIE, sessionVersionMatches, verifyToken } from "@/lib/jwt";

// Resolves a session token to the admin it belongs to. The role is read from
// the database on every call (never from the token or the client), so
// removing the role takes effect on the next request.
//   { status: 401 } – no session, or not a valid session for an active account
//   { status: 403 } – a valid session, but not an admin
//   { status: 200, admin: { _id, email, name } }
export async function resolveAdmin(token) {
  if (!token) return { status: 401 };
  let decoded;
  try {
    decoded = verifyToken(token);
  } catch {
    return { status: 401 };
  }
  if (!mongoose.isValidObjectId(decoded._id)) return { status: 401 };

  await connectDB();
  const user = await User.findById(decoded._id).select("email name role status sessionVersion").lean();
  if (!user || !sessionVersionMatches(decoded, user) || isBlockedStatus(user.status)) return { status: 401 };
  if (user.role !== "admin") return { status: 403 };
  return { status: 200, admin: { _id: user._id, email: user.email, name: user.name || null } };
}

const DENIED = {
  401: { code: "authentication_required", message: "Authentication required" },
  403: { code: "forbidden", message: "Admin access required" },
};

// For /api/admin/* routes: either { admin } or { response } carrying a 401/403.
export async function requireAdmin(req) {
  const result = await resolveAdmin(req.cookies.get(SESSION_COOKIE)?.value);
  if (result.status !== 200) {
    return {
      admin: null,
      response: NextResponse.json({ success: false, ...DENIED[result.status] }, { status: result.status }),
    };
  }
  return { admin: result.admin, response: null };
}

// For /admin pages (Server Components). Every page calls this itself:
// layouts are not re-rendered on client-side navigation, so a check in the
// layout alone would not run for every page.
export async function requireAdminPage() {
  const { cookies } = await import("next/headers");
  const store = await cookies();
  return resolveAdmin(store.get(SESSION_COOKIE)?.value);
}
