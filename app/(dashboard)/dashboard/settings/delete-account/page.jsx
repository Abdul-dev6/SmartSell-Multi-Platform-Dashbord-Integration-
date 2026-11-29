"use client";

import { useContext, useState } from "react";
import { signIn } from "next-auth/react";
import { PanelContext } from "@/components/dashboard/PanelContext";

const SELF = "/dashboard/settings/delete-account";

// Permanently deletes the signed-in seller's own account. The seller types
// their email and re-authenticates (password, or a fresh Google/GitHub
// sign-in); the server checks both (app/api/account/delete/route.js).
export default function DeleteAccountPage() {
  const { currentUser } = useContext(PanelContext);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (!currentUser) {
    return <main className="p-6 text-sm text-slate-500">Loading…</main>;
  }

  const usesPassword = currentUser.signInMethod === "password";
  const emailMatches = email.trim().toLowerCase() === String(currentUser.email || "").toLowerCase();
  const reauthed = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("reauth") === "1";

  const reauthenticate = (provider) => signIn(provider, { callbackUrl: `${SELF}?reauth=1` });

  const submit = async (event) => {
    event.preventDefault();
    if (!emailMatches) {
      setError("Type your account's email address exactly to confirm.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(usesPassword ? { email, password } : { email }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.message || "Your account could not be deleted. Please try again.");
        return;
      }
      // Full navigation: no dashboard state survives the deletion.
      window.location.assign(data.redirectTo || "/account-deleted");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto w-full max-w-2xl p-4 md:p-6">
      <section aria-labelledby="delete-heading" className="rounded-2xl border border-red-200 bg-white p-6">
        <h2 id="delete-heading" className="text-lg font-semibold text-red-800">Delete my account</h2>

        {currentUser.isAdmin ? (
          <p className="mt-3 text-sm text-slate-700">
            Admin accounts can&apos;t be deleted here. Remove your admin role first with{" "}
            <code className="rounded bg-slate-100 px-1">scripts/set-admin.js --remove</code>, then come back.
          </p>
        ) : (
          <>
            <div className="mt-3 space-y-2 text-sm text-slate-700">
              <p className="font-medium text-red-800">This is permanent and can&apos;t be undone.</p>
              <p>
                It deletes your SmartSell account, all synced marketplace data (products, orders, inventory, listings)
                and your expenses, calendar events and notifications. It also deletes the stored marketplace tokens and
                revokes SmartSell&apos;s Shopify access.
              </p>
              <p>
                eBay and Amazon have no way for us to revoke access: we delete our tokens, and you can also remove
                SmartSell in your eBay account settings or in Amazon Seller Central.
              </p>
            </div>

            <form onSubmit={submit} className="mt-5 flex flex-col gap-4">
              <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
                Type your email address ({currentUser.email}) to confirm
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="off"
                  required
                  className="rounded-xl border border-slate-300 px-3 py-2 font-normal"
                />
              </label>

              {usesPassword ? (
                <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
                  Your password
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                    className="rounded-xl border border-slate-300 px-3 py-2 font-normal"
                  />
                </label>
              ) : (
                <div className="flex flex-col gap-2 rounded-xl bg-slate-50 p-4 text-sm text-slate-700">
                  {reauthed ? (
                    <p role="status" className="text-emerald-800">
                      Signed in again. You can delete your account within the next 10 minutes.
                    </p>
                  ) : (
                    <p>Confirm it&apos;s you by signing in again with the account you use for SmartSell:</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => reauthenticate("google")} className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-medium hover:bg-slate-100">
                      Confirm with Google
                    </button>
                    <button type="button" onClick={() => reauthenticate("github")} className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-medium hover:bg-slate-100">
                      Confirm with GitHub
                    </button>
                  </div>
                </div>
              )}

              {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

              <div>
                <button
                  type="submit"
                  disabled={busy || !emailMatches || (usesPassword && !password)}
                  className="rounded-xl bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50"
                >
                  {busy ? "Deleting…" : "Permanently delete my account"}
                </button>
              </div>
            </form>
          </>
        )}
      </section>
    </main>
  );
}
