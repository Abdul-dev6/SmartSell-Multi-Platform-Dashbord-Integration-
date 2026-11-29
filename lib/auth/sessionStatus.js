import mongoose from "mongoose";
import connectDB from "@/lib/mongodb";
import User, { isBlockedStatus } from "@/models/User";
import { sessionVersionMatches, verifyToken } from "@/lib/jwt";
import { logWarn } from "@/lib/observability/log";

// "none"    – no session cookie
// "invalid" – forged or expired token, or the account no longer exists
//             (e.g. the user was deleted from the database), or the
//             account was signed out everywhere after it was issued, or
//             the account is suspended or being deleted
// "valid"   – signed token for an existing, active account
//
// If the database cannot be reached, a correctly signed token counts as
// valid: every API route and every admin page checks the account again, so
// this only decides which page to show and must not sign everyone out
// during an outage. The role is unknown then, so it is reported as "seller"
// (the least privileged).
export async function sessionInfo(token) {
  if (!token) return { status: "none", role: null };

  let decoded;
  try {
    decoded = verifyToken(token);
  } catch {
    return { status: "invalid", role: null };
  }
  if (!mongoose.isValidObjectId(decoded._id)) return { status: "invalid", role: null };

  try {
    await connectDB();
    const user = await User.findById(decoded._id).select("sessionVersion status role").lean();
    if (!user || !sessionVersionMatches(decoded, user) || isBlockedStatus(user.status)) {
      return { status: "invalid", role: null };
    }
    return { status: "valid", role: user.role === "admin" ? "admin" : "seller" };
  } catch (error) {
    logWarn(null, "session_check_db_unreachable", error);
    return { status: "valid", role: "seller" };
  }
}

export async function sessionStatus(token) {
  return (await sessionInfo(token)).status;
}
