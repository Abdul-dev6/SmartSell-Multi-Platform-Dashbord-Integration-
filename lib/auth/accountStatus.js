import mongoose from "mongoose";
import connectDB from "@/lib/mongodb";
import User, { BLOCKED_STATUSES } from "@/models/User";

// True when the account is suspended or being deleted. Background work
// (cron syncs, webhook processing) checks this before acting for a user; a
// missing account is not "suspended" (the callers already handle deleted users).
export async function isAccountSuspended(userId) {
  if (!userId || !mongoose.isValidObjectId(String(userId))) return false;
  await connectDB();
  return Boolean(await User.exists({ _id: userId, status: { $in: BLOCKED_STATUSES } }));
}
