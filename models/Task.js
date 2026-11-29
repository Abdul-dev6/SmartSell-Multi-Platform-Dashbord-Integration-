import mongoose from "mongoose";

// A seller's to-do item (Calendar → Tasks). Optional due date as a calendar
// day "YYYY-MM-DD" (no time zone conversion), like calendar events.
const TaskSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    title: { type: String, required: true, maxlength: 120 },
    dueDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/, default: null },
    priority: { type: String, enum: ["low", "normal", "high"], default: "normal" },
    done: { type: Boolean, default: false },
    doneAt: { type: Date, default: null },
  },
  { timestamps: true },
);

TaskSchema.index({ user: 1, done: 1, dueDate: 1 });

export default mongoose.models.Task || mongoose.model("Task", TaskSchema);
