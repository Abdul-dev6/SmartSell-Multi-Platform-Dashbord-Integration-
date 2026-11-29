import mongoose from "mongoose";

export const USER_ROLES = ["seller", "admin"];
// "deleting": account deletion has started (lib/account/deleteUserAccount.js).
export const USER_STATUSES = ["active", "suspended", "deleting"];
// Accounts in these states can't sign in, have no valid sessions and don't sync.
export const BLOCKED_STATUSES = ["suspended", "deleting"];
export const isBlockedStatus = (status) => BLOCKED_STATUSES.includes(status);

const userschema = new mongoose.Schema(
  {
    // Always stored trimmed and lowercase, so lookups can use the unique
    // index with an exact match.
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // bcrypt hash. Never returned unless selected explicitly
    // (.select("+password")), so no query can leak it by accident.
    password: { type: String, select: false },
    name: { type: String },
    // Raised by "Sign out everywhere"; sessions carrying an older value are
    // no longer accepted.
    sessionVersion: { type: Number, default: 0 },
    // Password reset: SHA-256 of the emailed token, and when it expires.
    // Never returned unless selected explicitly.
    passwordResetHash: { type: String, select: false },
    passwordResetExpires: { type: Date, select: false },
    // "seller" (everyone) or "admin". Never set from request input:
    // immutable, so ordinary updates silently ignore it, and only
    // scripts/set-admin.js changes it (with overwriteImmutable). Not
    // returned unless selected, so it can't leak into existing responses.
    role: { type: String, enum: USER_ROLES, default: "seller", immutable: true, select: false },
    // Suspended accounts can't sign in, their sessions end and their syncs
    // stop. Changed only through the Admin Console (lib/admin/users.js) and
    // account deletion ("deleting", until the document is removed).
    status: { type: String, enum: USER_STATUSES, default: "active" },
    suspendedAt: Date,
    suspendedReason: { type: String, maxlength: 500, select: false },
    lastLoginAt: Date,
  },
  { timestamps: true },
);

userschema.index({ role: 1 });
userschema.index({ status: 1 });
userschema.index({ createdAt: -1 });

const User = mongoose.models.User || mongoose.model("User", userschema);

export default User;
