import mongoose from "mongoose";
import { NextResponse } from "next/server";
import Task from "@/models/Task";
import { requireUser } from "@/lib/auth/GetCurrentUser";
import { readJsonBody } from "@/lib/auth/credentials";
import { toClientTask, validateTask } from "@/lib/tasks";
import { logError } from "@/lib/observability/log";

const notFound = () => NextResponse.json({ success: false, message: "Task not found" }, { status: 404 });

// Updates one of the user's tasks: { title?, dueDate?, priority?, done? }.
// Another user's task answers 404, the same as a missing one.
export async function PATCH(req, { params }) {
  try {
    const { user, response } = await requireUser(req);
    if (response) return response;
    const { id } = await params;
    if (!mongoose.isValidObjectId(id)) return notFound();
    const { value, errors } = validateTask(await readJsonBody(req), { mode: "update" });
    if (Object.keys(errors).length) {
      return NextResponse.json({ success: false, message: Object.values(errors)[0], errors }, { status: 400 });
    }
    const doc = await Task.findOneAndUpdate({ _id: id, user: user._id }, { $set: value }, { returnDocument: "after", runValidators: true }).lean();
    return doc ? NextResponse.json({ success: true, task: toClientTask(doc) }) : notFound();
  } catch (error) {
    logError(req, "update_task_failed", error, { message: false });
    return NextResponse.json({ success: false, message: "Could not update the task." }, { status: 500 });
  }
}

export async function DELETE(req, { params }) {
  try {
    const { user, response } = await requireUser(req);
    if (response) return response;
    const { id } = await params;
    if (!mongoose.isValidObjectId(id)) return notFound();
    const result = await Task.deleteOne({ _id: id, user: user._id });
    return result.deletedCount ? NextResponse.json({ success: true }) : notFound();
  } catch (error) {
    logError(req, "delete_task_failed", error, { message: false });
    return NextResponse.json({ success: false, message: "Could not delete the task." }, { status: 500 });
  }
}
