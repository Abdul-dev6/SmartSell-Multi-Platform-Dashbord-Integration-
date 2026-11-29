"use client";

import { useState } from "react";
import useApiData from "@/components/dashboard/shared/useApiData";
import LoadState from "@/components/dashboard/shared/LoadState";

const PRIORITY = { high: ["High", "bg-red-50 text-red-700"], normal: ["Normal", "bg-slate-100 text-slate-600"], low: ["Low", "bg-sky-50 text-sky-700"] };

const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// To-do list beside the calendar: add, tick off, and delete tasks.
export default function TasksPanel() {
  const { body, error, loading, reload } = useApiData("/api/tasks");
  const tasks = body?.data || [];
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [priority, setPriority] = useState("normal");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const today = todayKey();

  const call = async (url, method, payload) => {
    setMessage("");
    const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: payload ? JSON.stringify(payload) : undefined });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setMessage(data.message || "That didn't work. Please try again.");
      return false;
    }
    await reload();
    return true;
  };

  const add = async (event) => {
    event.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    if (await call("/api/tasks", "POST", { title, dueDate: dueDate || null, priority })) {
      setTitle("");
      setDueDate("");
      setPriority("normal");
    }
    setBusy(false);
  };

  const open = tasks.filter((t) => !t.done);
  const done = tasks.filter((t) => t.done);

  return (
    <section aria-labelledby="tasks-heading" className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 id="tasks-heading" className="text-lg font-semibold text-slate-900">Tasks</h2>
        <span className="text-xs text-slate-500">{open.length} open · {done.length} done</span>
      </div>

      <form onSubmit={add} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
        <input aria-label="New task" placeholder="Add a task, e.g. Restock blue mugs" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
        <input aria-label="Due date" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
        <select aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
          <option value="high">High</option>
          <option value="normal">Normal</option>
          <option value="low">Low</option>
        </select>
        <button type="submit" disabled={busy || !title.trim()} className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50">
          Add
        </button>
      </form>
      {message && <p role="alert" className="mt-2 text-sm text-red-700">{message}</p>}

      <LoadState loading={loading && !body} error={error} onRetry={reload} />

      <ul className="mt-4 divide-y divide-slate-100">
        {[...open, ...done].map((t) => {
          const overdue = !t.done && t.dueDate && t.dueDate < today;
          const [pLabel, pTone] = PRIORITY[t.priority] || PRIORITY.normal;
          return (
            <li key={t.id} className="flex items-center gap-3 py-2">
              <input
                type="checkbox"
                checked={t.done}
                onChange={() => call(`/api/tasks/${t.id}`, "PATCH", { done: !t.done })}
                aria-label={`${t.done ? "Mark not done" : "Mark done"}: ${t.title}`}
                className="h-4 w-4 accent-indigo-600"
              />
              <span className={`flex-1 text-sm ${t.done ? "text-slate-400 line-through" : "text-slate-800"}`}>{t.title}</span>
              <span className={`rounded-md px-1.5 py-0.5 text-xs ${pTone}`}>{pLabel}</span>
              {t.dueDate && (
                <span className={`whitespace-nowrap text-xs ${overdue ? "font-medium text-red-700" : "text-slate-500"}`}>
                  {overdue ? "Overdue · " : t.dueDate === today ? "Today · " : ""}
                  {t.dueDate}
                </span>
              )}
              <button type="button" onClick={() => call(`/api/tasks/${t.id}`, "DELETE")} aria-label={`Delete task: ${t.title}`} className="rounded-lg px-2 py-1 text-xs text-slate-400 hover:bg-red-50 hover:text-red-700">
                Delete
              </button>
            </li>
          );
        })}
        {!loading && !tasks.length && <li className="py-3 text-sm text-slate-500">No tasks yet.</li>}
      </ul>
    </section>
  );
}
