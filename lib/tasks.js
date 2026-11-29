// Validation and client shape for tasks (Calendar → Tasks).

export const MAX_TASKS = 500;
const PRIORITIES = ["low", "normal", "high"];
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

// mode "create": title required. mode "update": only the given fields.
// Returns { value, errors }; unknown fields (including `user`) are ignored.
export function validateTask(body, { mode = "create" } = {}) {
  const input = body && typeof body === "object" ? body : {};
  const value = {};
  const errors = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(input, k);

  if (mode === "create" || has("title")) {
    const title = typeof input.title === "string" ? input.title.trim() : "";
    if (!title) errors.title = "Enter a task.";
    else if (title.length > 120) errors.title = "A task can be at most 120 characters.";
    else value.title = title;
  }
  if (has("dueDate")) {
    if (input.dueDate === null || input.dueDate === "") value.dueDate = null;
    else if (typeof input.dueDate !== "string" || !DATE_RE.test(input.dueDate) || Number.isNaN(Date.parse(`${input.dueDate}T00:00:00Z`))) errors.dueDate = "Pick a valid due date.";
    else value.dueDate = input.dueDate;
  }
  if (has("priority")) {
    if (!PRIORITIES.includes(input.priority)) errors.priority = "Priority must be low, normal or high.";
    else value.priority = input.priority;
  }
  if (has("done")) {
    if (typeof input.done !== "boolean") errors.done = "done must be true or false.";
    else {
      value.done = input.done;
      value.doneAt = input.done ? new Date() : null;
    }
  }
  if (mode === "update" && !Object.keys(value).length && !Object.keys(errors).length) errors.body = "Nothing to change.";
  return { value, errors };
}

export function toClientTask(doc) {
  return {
    id: String(doc._id),
    title: doc.title,
    dueDate: doc.dueDate || null,
    priority: doc.priority || "normal",
    done: Boolean(doc.done),
    doneAt: doc.doneAt || null,
    createdAt: doc.createdAt,
  };
}
