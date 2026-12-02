import mongoose from "mongoose";

const DarazOrderItemSchema = new mongoose.Schema(
  {
    orderItemId: String,
    name: String,
    sku: String,
    quantity: { type: Number, default: 1 },
    price: Number,
    status: String,
  },
  { _id: false },
);

// A Daraz order. Buyer data is kept to a minimum: first name and city only
// (no last name, address, phone or email).
const DarazOrderSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    darazAccount: { type: mongoose.Schema.Types.ObjectId, ref: "DarazAccount", required: true },
    orderId: { type: String, required: true, maxlength: 40 },
    orderNumber: String,
    status: String,
    customerName: { type: String, maxlength: 100 },
    city: { type: String, maxlength: 100 },
    price: Number,
    paymentMethod: String,
    items: { type: [DarazOrderItemSchema], default: [] },
    createdAtDaraz: Date,
    updatedAtDaraz: Date,
    isMock: { type: Boolean, default: false },
  },
  { timestamps: true },
);

DarazOrderSchema.index({ darazAccount: 1, orderId: 1 }, { unique: true });
DarazOrderSchema.index({ user: 1, status: 1, createdAtDaraz: -1 });

export default mongoose.models.DarazOrder || mongoose.model("DarazOrder", DarazOrderSchema);
