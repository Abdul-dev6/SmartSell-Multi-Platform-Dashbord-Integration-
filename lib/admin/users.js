import connectDB from "@/lib/mongodb";
import User from "@/models/User";
import SyncError from "@/models/SyncError";
import { connectedMarketplacesByUser, connectionsOf } from "@/lib/admin/connections";
import { writeAudit } from "@/lib/admin/audit";
import { AdminInputError, assertReasonOmitsIdentity, escapeRegex } from "@/lib/admin/validate";
import { deleteUserAccount } from "@/lib/account/deleteUserAccount";

// Account metadata the Admin Console may show. Password, reset hash and
// session version are never selected.
const LIST_FIELDS = "name email createdAt lastLoginAt role status";
const DETAIL_FIELDS = "name email createdAt updatedAt lastLoginAt role status suspendedAt suspendedReason";

const roleOf = (user) => (user.role === "admin" ? "admin" : "seller");
const statusOf = (user) => (user.status === "suspended" || user.status === "deleting" ? user.status : "active");

export async function listUsers({ q = "", page = 1, limit = 25 }) {
  await connectDB();
  const filter = q
    ? { $or: [{ email: { $regex: escapeRegex(q.toLowerCase()) } }, { name: { $regex: escapeRegex(q), $options: "i" } }] }
    : {};
  const [total, rows] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter)
      .select(LIST_FIELDS)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
  ]);
  const marketplaces = await connectedMarketplacesByUser(rows.map((u) => u._id));
  return {
    total,
    page,
    limit,
    users: rows.map((u) => ({
      id: String(u._id),
      name: u.name || null,
      email: u.email,
      signupAt: u.createdAt || null,
      lastLoginAt: u.lastLoginAt || null,
      role: roleOf(u),
      status: statusOf(u),
      marketplaces: marketplaces[String(u._id)] || [],
    })),
  };
}

const RECENT_ERRORS_PER_CONNECTION = 5;

// Account metadata and each connection's status, last sync and recent error
// types. Writes the "user.view" audit entry before returning anything.
export async function getUserDetail(userId, { admin, ip }) {
  await connectDB();
  const user = await User.findById(userId).select(DETAIL_FIELDS).lean();
  if (!user) return null;

  await writeAudit({ admin: admin._id, action: "user.view", target: user._id, ip });

  const [hasPassword, connections] = await Promise.all([
    User.exists({ _id: user._id, password: { $exists: true, $ne: null } }),
    connectionsOf(user._id),
  ]);
  const errors = connections.length
    ? await SyncError.find({ user: user._id, connection: { $in: connections.map((c) => c._id) } })
        .select("connection kind outcome errorType occurredAt")
        .sort({ occurredAt: -1 })
        .limit(RECENT_ERRORS_PER_CONNECTION * connections.length)
        .lean()
    : [];

  return {
    id: String(user._id),
    name: user.name || null,
    email: user.email,
    signupAt: user.createdAt || null,
    updatedAt: user.updatedAt || null,
    lastLoginAt: user.lastLoginAt || null,
    role: roleOf(user),
    status: statusOf(user),
    suspendedAt: user.suspendedAt || null,
    suspendedReason: user.status === "suspended" ? user.suspendedReason || null : null,
    signInMethod: hasPassword ? "password" : "google_or_github",
    connections: connections.map((c) => ({
      marketplace: c.marketplace,
      environment: c.environment,
      status: c.status,
      connectedAt: c.connectedAt,
      disconnectedAt: c.disconnectedAt,
      lastSyncAt: c.lastSyncAt,
      lastSyncStatus: c.lastSyncStatus,
      lastSuccessfulSyncAt: c.lastSuccessfulSyncAt,
      recentErrors: errors
        .filter((e) => String(e.connection) === String(c._id))
        .slice(0, RECENT_ERRORS_PER_CONNECTION)
        .map((e) => ({ kind: e.kind, outcome: e.outcome, errorType: e.errorType, at: e.occurredAt })),
    })),
  };
}

export class AdminActionError extends Error {
  constructor(code, message, status = 409) {
    super(message);
    this.name = "AdminActionError";
    this.code = code;
    this.status = status;
  }
}

// Suspends a seller: they can't sign in, every session ends (session
// version raised) and their syncs stop (checked by the sync code). Admins
// can't be suspended (remove the role with scripts/set-admin.js first), and
// an admin can't suspend themselves.
export async function suspendUser(targetId, { admin, reason, ip }) {
  await connectDB();
  if (String(targetId) === String(admin._id)) {
    throw new AdminActionError("cannot_suspend_self", "You can't suspend your own account.");
  }
  const target = await User.findById(targetId).select("role status email name").lean();
  if (!target) throw new AdminActionError("not_found", "User not found.", 404);
  assertReasonOmitsIdentity(reason, target);
  if (target.role === "admin") {
    throw new AdminActionError("cannot_suspend_admin", "Admins can't be suspended. Remove the admin role first.");
  }
  if (target.status === "suspended") throw new AdminActionError("already_suspended", "This user is already suspended.");

  const result = await User.updateOne(
    { _id: targetId, status: { $ne: "suspended" }, role: { $ne: "admin" } },
    { $set: { status: "suspended", suspendedAt: new Date(), suspendedReason: reason }, $inc: { sessionVersion: 1 } },
  );
  if (!result.modifiedCount) throw new AdminActionError("conflict", "The user changed meanwhile. Reload and try again.");

  await writeAudit({ admin: admin._id, action: "user.suspend", target: targetId, reason, ip });
  return { id: String(targetId), status: "suspended" };
}

export async function unsuspendUser(targetId, { admin, reason, ip }) {
  await connectDB();
  const target = await User.findById(targetId).select("status email name").lean();
  if (!target) throw new AdminActionError("not_found", "User not found.", 404);
  assertReasonOmitsIdentity(reason, target);
  if (target.status !== "suspended") throw new AdminActionError("not_suspended", "This user is not suspended.");

  const result = await User.updateOne(
    { _id: targetId, status: "suspended" },
    { $set: { status: "active" }, $unset: { suspendedAt: 1, suspendedReason: 1 } },
  );
  if (!result.modifiedCount) throw new AdminActionError("conflict", "The user changed meanwhile. Reload and try again.");

  await writeAudit({ admin: admin._id, action: "user.unsuspend", target: targetId, reason, ip });
  return { id: String(targetId), status: "active" };
}

// Permanently deletes a user (active or suspended) through the shared
// deletion service. The admin confirms by typing the user's email exactly.
// Admins can't be deleted (remove the role first) and an admin can't delete
// themselves. The audit entry holds the user id, reason, IP and revoke
// outcomes; never the email or name.
export async function adminDeleteUser(targetId, { admin, email, reason, ip }) {
  await connectDB();
  if (String(targetId) === String(admin._id)) {
    throw new AdminActionError("cannot_delete_self", "You can't delete your own account from the Admin Console.");
  }
  const target = await User.findById(targetId).select("role status email name").lean();
  if (!target) throw new AdminActionError("not_found", "User not found.", 404);
  if (target.role === "admin") {
    throw new AdminActionError("cannot_delete_admin", "Admins can't be deleted. Remove the admin role first.");
  }
  if (email !== target.email) throw new AdminInputError("The email doesn't match this account.", "email");
  assertReasonOmitsIdentity(reason, target);

  const result = await deleteUserAccount(target._id);
  await writeAudit({ admin: admin._id, action: "user.delete", target: target._id, reason, ip, revoke: result.revoke || undefined });
  return { id: String(target._id), status: result.status, revoke: result.revoke };
}
