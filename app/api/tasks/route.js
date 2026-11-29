import { NextResponse } from "next/server";
import Task from "@/models/Task";
import { requireUser } from "@/lib/auth/GetCurrentUser";
import { readJsonBody } from "@/lib/auth/credentials";
import { MAX_TASKS, toClientTask, validateTask } from "@/lib/tasks";
import { logError } from "@/lib/observability/log";

// The signed-in user's tasks: open ones first (by due date), then done.
export async function GET(req) {
  try {
    const { user, response } = await requireUser(req);
    if (response) return response;
    const docs = await Task.find({ user: user._id }).sort({ done: 1, dueDate: 1, createdAt: 1 }).limit(MAX_TASKS).lean();
    // Tasks without a due date go after dated ones.
    const tasks = docs.map(toClientTask).sort((a, b) => Number(a.done) - Number(b.done) || (a.dueDate ? 0 : 1) - (b.dueDate ? 0 : 1));
    return NextResponse.json({ success: true, data: tasks });
  } catch (error) {
    logError(req, "list_tasks_failed", error, { message: false });
    return NextResponse.json({ success: false, message: "Could not load tasks." }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const { user, response } = await requireUser(req);
    if (response) return response;
    const { value, errors } = validateTask(await readJsonBody(req), { mode: "create" });
    if (Object.keys(errors).length) {
      return NextResponse.json({ success: false, message: Object.values(errors)[0], errors }, { status: 400 });
    }
    if ((await Task.countDocuments({ user: user._id })) >= MAX_TASKS) {
      return NextResponse.json({ success: false, message: `You can keep up to ${MAX_TASKS} tasks. Delete done ones first.` }, { status: 409 });
    }
    const doc = await Task.create({ ...value, user: user._id });
    return NextResponse.json({ success: true, task: toClientTask(doc) }, { status: 201 });
  } catch (error) {
    logError(req, "create_task_failed", error, { message: false });
    return NextResponse.json({ success: false, message: "Could not save the task." }, { status: 500 });
  }
}
