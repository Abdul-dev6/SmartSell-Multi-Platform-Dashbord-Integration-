import mongoose from "mongoose";

// Append-only record of what admins do in the Admin Console: every change
// (suspend, unsuspend, delete, role grant/removal) and every view of a user's
// detail page, plus sellers deleting their own account (actor "self").
// Entries hold user ids only, never a user's email or name (admin-typed
// reasons that contain them are rejected, see lib/admin/validate.js).
// Entries are never updated or deleted through the model: every
// update/delete/replace path throws. (A raw driver call could still bypass
// this; nothing in the app makes one.)
export const AUDIT_ACTIONS = ["user.view", "user.suspend", "user.unsuspend", "user.delete", "role.grant", "role.revoke"];
// Outcome of revoking a marketplace's access during account deletion.
export const REVOKE_OUTCOME = /^(none|revoked|already_revoked|not_supported|failed:[a-z_]+)$/;

const RevokeSchema = new mongoose.Schema(
  {
    shopify: { type: String, match: REVOKE_OUTCOME },
    ebay: { type: String, match: REVOKE_OUTCOME },
    amazon: { type: String, match: REVOKE_OUTCOME },
  },
  { _id: false },
);

const AdminAuditLogSchema = new mongoose.Schema(
  {
    // The admin's user id; null when the actor is the CLI (scripts/set-admin.js)
    // or the user themselves ("self").
    admin: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    actor: { type: String, enum: ["admin", "cli", "self"], required: true },
    action: { type: String, enum: AUDIT_ACTIONS, required: true },
    target: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    reason: { type: String, maxlength: 500 },
    ip: { type: String, maxlength: 64 },
    // "user.delete" only: what happened to each marketplace's access.
    revoke: { type: RevokeSchema, default: undefined },
    at: { type: Date, default: Date.now, required: true },
  },
  { versionKey: false },
);

AdminAuditLogSchema.index({ at: -1 });
AdminAuditLogSchema.index({ target: 1, at: -1 });

const appendOnly = function () {
  throw new Error("AdminAuditLog is append-only");
};

for (const op of [
  "updateOne",
  "updateMany",
  "findOneAndUpdate",
  "replaceOne",
  "findOneAndReplace",
  "deleteOne",
  "deleteMany",
  "findOneAndDelete",
]) {
  AdminAuditLogSchema.pre(op, appendOnly);
}
// Document-level: re-saving or deleting an existing entry.
AdminAuditLogSchema.pre("save", function () {
  if (!this.isNew) throw new Error("AdminAuditLog is append-only");
});
AdminAuditLogSchema.pre("deleteOne", { document: true, query: false }, appendOnly);
AdminAuditLogSchema.pre("updateOne", { document: true, query: false }, appendOnly);
// bulkWrite may only insert.
AdminAuditLogSchema.pre("bulkWrite", function (next, ops) {
  const list = Array.isArray(next) ? next : ops;
  if ((list || []).some((op) => !op.insertOne)) throw new Error("AdminAuditLog is append-only");
});

const AdminAuditLog = mongoose.models.AdminAuditLog || mongoose.model("AdminAuditLog", AdminAuditLogSchema);

export default AdminAuditLog;
