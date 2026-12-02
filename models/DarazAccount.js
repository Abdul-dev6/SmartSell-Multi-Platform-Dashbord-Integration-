import mongoose from "mongoose";

// A seller's connected Daraz shop. Tokens are encrypted at rest (AES-256-GCM,
// lib/security/secrets.js) and never selected unless asked for explicitly.
const DarazAccountSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    sellerId: { type: String, required: true, maxlength: 64 },
    shortCode: { type: String, maxlength: 64 },
    country: { type: String, default: "PK", maxlength: 4 },
    // The Daraz login (seller account name) that authorized SmartSell.
    account: { type: String, maxlength: 200 },
    shopName: { type: String, maxlength: 200 },
    accessToken: { type: String, select: false },
    refreshToken: { type: String, select: false },
    accessTokenExpiresAt: Date,
    refreshTokenExpiresAt: Date,
    status: { type: String, enum: ["active", "expired", "revoked"], default: "active" },
    // Mock shops never call Daraz (DARAZ_MODE=mock).
    isMock: { type: Boolean, default: false },
    lastSyncedAt: Date,
    lastError: { type: String, maxlength: 300 },
  },
  { timestamps: true },
);

DarazAccountSchema.index({ user: 1, sellerId: 1 }, { unique: true });
DarazAccountSchema.index({ sellerId: 1 });

export default mongoose.models.DarazAccount || mongoose.model("DarazAccount", DarazAccountSchema);
