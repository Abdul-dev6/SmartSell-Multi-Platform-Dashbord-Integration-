"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

const MIN = 3;
const MAX = 500;

// "Danger zone" delete, separate from Suspend. The admin types the user's
// email exactly and gives a reason; the server checks both.
export default function DeleteUserControl({ userId, email, disabledReason }) {
  const router = useRouter();
  const dialogRef = useRef(null);
  const [typedEmail, setTypedEmail] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const emailMatches = typedEmail.trim().toLowerCase() === email.toLowerCase();
  const trimmed = reason.trim();

  const open = () => {
    setTypedEmail("");
    setReason("");
    setError("");
    dialogRef.current?.showModal();
  };
  const close = () => dialogRef.current?.close();

  const submit = async (event) => {
    event.preventDefault();
    if (!emailMatches) {
      setError("Type the user's email address exactly.");
      return;
    }
    if (trimmed.length < MIN || trimmed.length > MAX) {
      setError(`Enter a reason of ${MIN}–${MAX} characters.`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/users/${userId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: typedEmail.trim(), reason: trimmed }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.message || "That didn't work. Please try again.");
        return;
      }
      close();
      router.push("/admin/users?deleted=1");
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="danger-heading" className="rounded-2xl border border-red-300 bg-red-50 p-5">
      <h2 id="danger-heading" className="text-sm font-semibold uppercase tracking-wide text-red-800">Danger zone</h2>
      <p className="mt-2 text-sm text-red-900">
        Deleting this user permanently deletes their account, all synced marketplace data and stored tokens, and revokes
        SmartSell&apos;s Shopify access. It can&apos;t be undone. Suspending first is not required.
      </p>
      <div className="mt-4">
        {disabledReason ? (
          <p className="text-sm text-slate-600">{disabledReason}</p>
        ) : (
          <button type="button" onClick={open} className="rounded-xl bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800">
            Delete user
          </button>
        )}
      </div>

      <dialog ref={dialogRef} aria-labelledby="delete-title" className="w-full max-w-md rounded-2xl p-0 backdrop:bg-slate-900/40">
        <form onSubmit={submit} className="flex flex-col gap-4 p-6">
          <h2 id="delete-title" className="text-lg font-semibold text-red-800">Permanently delete this user?</h2>
          <p className="text-sm text-slate-700">
            This permanently deletes the account and everything SmartSell holds for it. It can&apos;t be undone.
          </p>
          <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
            Type the user&apos;s email ({email}) to confirm
            <input
              type="email"
              value={typedEmail}
              onChange={(e) => setTypedEmail(e.target.value)}
              autoComplete="off"
              required
              className="rounded-xl border border-slate-300 px-3 py-2 font-normal"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
            Reason (required, recorded in the audit log; don&apos;t include the user&apos;s email or name)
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
              disabled={busy || !emailMatches || trimmed.length < MIN}
              className="rounded-xl bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50"
            >
              {busy ? "Deleting…" : "Delete permanently"}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
