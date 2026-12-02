import mongoose from "mongoose";

// One Daraz sync run (products or orders) for one shop. The last successful
// run's start time is where the next incremental sync begins.
const SyncLogSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    darazAccount: { type: mongoose.Schema.Types.ObjectId, ref: "DarazAccount", required: true },
    type: { type: String, enum: ["products", "orders"], required: true },
    startedAt: { type: Date, required: true },
    finishedAt: Date,
    status: { type: String, enum: ["success", "failed"], required: true },
    itemsSynced: { type: Number, default: 0 },
    error: { type: String, maxlength: 300 },
    // Kept 90 days.
    expiresAt: { type: Date, default: () => new Date(Date.now() + 90 * 86400000) },
  },
  { versionKey: false },
);

SyncLogSchema.index({ darazAccount: 1, type: 1, status: 1, startedAt: -1 });
SyncLogSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.models.SyncLog || mongoose.model("SyncLog", SyncLogSchema);
