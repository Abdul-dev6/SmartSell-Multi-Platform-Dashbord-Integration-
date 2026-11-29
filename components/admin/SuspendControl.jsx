"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

const MIN = 3;
const MAX = 500;

// Suspend or unsuspend, behind a confirmation dialog with a required reason.
export default function SuspendControl({ userId, status, disabledReason }) {
  const router = useRouter();
  const dialogRef = useRef(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const suspending = status !== "suspended";
  const action = suspending ? "suspend" : "unsuspend";
  const trimmed = reason.trim();

  const open = () => {
    setReason("");
    setError("");
    dialogRef.current?.showModal();
  };
  const close = () => dialogRef.current?.close();

  const submit = async (event) => {
    event.preventDefault();
    if (trimmed.length < MIN || trimmed.length > MAX) {
      setError(`Enter a reason of ${MIN}–${MAX} characters.`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/users/${userId}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: trimmed }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.message || "That didn't work. Please try again.");
        return;
      }
      close();
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  if (disabledReason) {
    return <p className="text-sm text-slate-500">{disabledReason}</p>;
  }

  return (
    <>
      <button
        type="button"
        onClick={open}
        className={
          suspending
            ? "rounded-xl bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800"
            : "rounded-xl bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800"
        }
      >
        {suspending ? "Suspend user" : "Unsuspend user"}
      </button>

      <dialog ref={dialogRef} aria-labelledby="suspend-title" className="w-full max-w-md rounded-2xl p-0 backdrop:bg-slate-900/40">
        <form onSubmit={submit} className="flex flex-col gap-4 p-6">
          <h2 id="suspend-title" className="text-lg font-semibold text-slate-900">
            {suspending ? "Suspend this user?" : "Unsuspend this user?"}
          </h2>
          <p className="text-sm text-slate-600">
            {suspending
              ? "They will be signed out everywhere, won't be able to sign in, and their store syncs will stop."
              : "They will be able to sign in again, and their store syncs will resume."}
          </p>
          <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
            Reason (required, recorded in the audit log)
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              minLength={MIN}
              maxLength={MAX}
              rows={3}
              className="rounded-xl border border-slate-300 px-3 py-2 font-normal"
            />
          </label>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={close} className="rounded-xl px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100">
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || trimmed.length < MIN}
              className={`rounded-xl px-4 py-2 text-sm font-medium text-white disabled:opacity-50 ${suspending ? "bg-red-700 hover:bg-red-800" : "bg-emerald-700 hover:bg-emerald-800"}`}
            >
              {busy ? "Saving…" : suspending ? "Suspend" : "Unsuspend"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
