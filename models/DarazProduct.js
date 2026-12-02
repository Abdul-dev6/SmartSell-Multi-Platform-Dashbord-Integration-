import mongoose from "mongoose";

const DarazSkuSchema = new mongoose.Schema(
  {
    sellerSku: { type: String, required: true, maxlength: 200 },
    skuId: String,
    color: String,
    size: String,
    price: Number,
    specialPrice: Number,
    quantity: Number,
    status: String,
  },
  { _id: false },
);

// A product in the seller's Daraz shop (one item, one or more SKUs).
// pendingSync: a change saved in SmartSell that Daraz has not accepted yet;
// the sync job sends it again.
const DarazProductSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    darazAccount: { type: mongoose.Schema.Types.ObjectId, ref: "DarazAccount", required: true },
    itemId: { type: String, required: true, maxlength: 40 },
    name: { type: String, maxlength: 500 },
    category: String,
    brand: String,
    description: { type: String, maxlength: 25000 },
    images: { type: [String], default: [] },
    skus: { type: [DarazSkuSchema], default: [] },
    status: String,
    isMock: { type: Boolean, default: false },
    pendingSync: { type: Boolean, default: false },
    lastError: { type: String, maxlength: 500 },
    updatedAtDaraz: Date,
  },
  { timestamps: true },
);

DarazProductSchema.index({ darazAccount: 1, itemId: 1 }, { unique: true });
DarazProductSchema.index({ user: 1, darazAccount: 1, name: 1 });
DarazProductSchema.index({ darazAccount: 1, pendingSync: 1 });

export default mongoose.models.DarazProduct || mongoose.model("DarazProduct", DarazProductSchema);
