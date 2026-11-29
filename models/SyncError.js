import mongoose from "mongoose";

// One row per failed (or partly failed) marketplace sync or webhook, for the
// Admin Console's system health view. Deliberately holds no message text,
// payload, product, order or buyer data: only which marketplace, whose
// connection, a fixed error type and when. Rows expire after 30 days.
export const SYNC_ERROR_TYPES = ["auth_expired", "rate_limited", "permission_denied", "network", "validation", "unknown"];
export const SYNC_ERROR_MARKETPLACES = ["shopify", "ebay", "amazon"];
export const SYNC_ERROR_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const SyncErrorSchema = new mongoose.Schema(
  {
    marketplace: { type: String, enum: SYNC_ERROR_MARKETPLACES, required: true },
    kind: { type: String, enum: ["sync", "webhook"], required: true },
    // "failed": nothing synced; "partial": some steps failed.
    outcome: { type: String, enum: ["failed", "partial"], default: "failed" },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // The ShopifyStore / EbayAccount / AmazonAccount the failure belongs to.
    connection: { type: mongoose.Schema.Types.ObjectId },
    errorType: { type: String, enum: SYNC_ERROR_TYPES, required: true },
    occurredAt: { type: Date, default: Date.now, required: true },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

SyncErrorSchema.index({ occurredAt: -1 });
SyncErrorSchema.index({ user: 1, occurredAt: -1 });
SyncErrorSchema.index({ connection: 1, occurredAt: -1 });
SyncErrorSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const SyncError = mongoose.models.SyncError || mongoose.model("SyncError", SyncErrorSchema);

export default SyncError;
