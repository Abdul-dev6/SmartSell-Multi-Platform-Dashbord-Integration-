import connectDB from "@/lib/mongodb";
import AdminAuditLog from "@/models/AdminAuditLog";

// Appends one entry. Throws if it can't be written: an admin action whose
// audit entry fails is not reported as done (callers write the entry first
// for views, and right after the change for state changes).
export async function writeAudit({ admin, actor = "admin", action, target, reason, ip, revoke }) {
  await connectDB();
  await AdminAuditLog.create({
    admin: admin || null,
    actor,
    action,
    target,
    reason: reason || undefined,
    ip: typeof ip === "string" ? ip.slice(0, 64) : undefined,
    revoke: revoke || undefined,
    at: new Date(),
  });
}

export async function listAudit({ page, limit }) {
  await connectDB();
  const [total, rows] = await Promise.all([
    AdminAuditLog.estimatedDocumentCount(),
    AdminAuditLog.find({})
      .sort({ at: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate({ path: "admin", select: "email" })
      .lean(),
  ]);
  return {
    total,
    page,
    limit,
    entries: rows.map((row) => ({
      id: String(row._id),
      actor: row.actor,
      admin: row.admin ? { id: String(row.admin._id), email: row.admin.email } : null,
      action: row.action,
      targetUserId: String(row.target),
      reason: row.reason || null,
      ip: row.ip || null,
      revoke: row.revoke || null,
      at: row.at,
    })),
  };
}
