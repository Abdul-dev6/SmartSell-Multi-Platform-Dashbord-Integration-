"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, AlertTriangle, RefreshCw, Store, Unplug, Package, ShoppingCart, FlaskConical } from "lucide-react";
import useApiData from "@/components/dashboard/shared/useApiData";

// Daraz card on the Integrations page: connect / reconnect / disconnect, the
// connection status, when it last synced, and "Sync now". Shows a "Mock data"
// badge while DARAZ_MODE=mock (the demo shop).

const REASONS = {
  not_configured: "Daraz is not configured on the server yet.",
  invalid_state: "The Daraz authorization could not be verified. Please try again.",
  denied: "The Daraz authorization was cancelled.",
  missing_code: "Daraz did not return an authorization code. Please try again.",
  token_exchange_failed: "Daraz could not complete the authorization. Please try again.",
  linked_elsewhere: "This Daraz shop is already connected to another SmartSell account.",
  sign_in_required: "Sign in again, then connect Daraz.",
  connect_failed: "Could not connect to Daraz. Please try again.",
  callback_failed: "Could not finish connecting Daraz. Please try again.",
};

function ago(value) {
  if (!value) return "never";
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return new Date(value).toLocaleDateString();
}

export default function DarazPanel() {
  const params = useSearchParams();
  const { body, error, loading, reload } = useApiData("/api/daraz/status");
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState(() => {
    if (params.get("daraz") === "connected") return { type: "success", text: "Daraz shop connected. SmartSell is importing your products and orders." };
    if (params.get("daraz") === "error") return { type: "error", text: REASONS[params.get("reason")] || REASONS.connect_failed };
    return null;
  });
  // Re-render every minute so "X min ago" stays current.
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 60000);
    return () => clearInterval(timer);
  }, []);

  const call = async (url, label) => {
    setBusy(label);
    setNotice(null);
    try {
      const response = await fetch(url, { method: "POST" });
      const data = await response.json().catch(() => ({}));
      setNotice({ type: response.ok ? "success" : "error", text: data.message || (response.ok ? "Done." : "That didn't work. Please try again.") });
      await reload();
    } catch {
      setNotice({ type: "error", text: "Could not reach the server." });
    } finally {
      setBusy(null);
    }
  };

  const status = body?.connected ? body : null;
  const account = status?.account;
  const expired = account && account.status !== "active";
  const mock = body?.mode === "mock" || account?.isMock;

  return (
    <section aria-labelledby="daraz-heading" className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-orange-500 text-white">
            <Store className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <h2 id="daraz-heading" className="flex flex-wrap items-center gap-2 text-lg font-semibold text-slate-900">
              Daraz
              {mock && (
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                  <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" /> Mock data
                </span>
              )}
            </h2>
            <p className="text-sm text-slate-500">Products, prices, stock and orders from your Daraz shop.</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {!status && !loading && (
            <a href="/api/daraz/connect" className="rounded-xl bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600">
              Connect Daraz
            </a>
          )}
          {status && expired && (
            <a href="/api/daraz/connect" className="rounded-xl bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600">
              Reconnect
            </a>
          )}
          {status && !expired && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => call("/api/daraz/sync", "sync")}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${busy === "sync" ? "animate-spin" : ""}`} aria-hidden="true" />
              {busy === "sync" ? "Syncing…" : "Sync now"}
            </button>
          )}
          {status && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                if (window.confirm("Disconnect Daraz? SmartSell deletes its Daraz tokens and every product and order it synced from Daraz.")) call("/api/daraz/disconnect", "disconnect");
              }}
              className="inline-flex items-center gap-2 rounded-xl border border-red-200 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
            >
              <Unplug className="h-4 w-4" aria-hidden="true" /> Disconnect
            </button>
          )}
        </div>
      </div>

      {notice && (
        <p role={notice.type === "error" ? "alert" : "status"} className={`mt-4 flex items-start gap-2 rounded-xl px-4 py-3 text-sm ${notice.type === "error" ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800"}`}>
          {notice.type === "error" ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
          {notice.text}
        </p>
      )}
      {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
      {loading && !body && <div className="mt-4 h-16 animate-pulse rounded-xl bg-slate-100" aria-hidden="true" />}

      {status && (
        <div className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl bg-slate-50 p-3">
            <p className="text-xs text-slate-500">Status</p>
            <p className={`font-medium ${expired ? "text-red-700" : "text-emerald-700"}`}>{expired ? "Authorization expired" : "Connected"}</p>
            <p className="truncate text-xs text-slate-500">{account.shopName || "Daraz shop"}</p>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <p className="text-xs text-slate-500">Last synced</p>
            <p className="font-medium text-slate-900">{ago(account.lastSyncedAt)}</p>
            {status.lastSync?.status === "failed" && <p className="text-xs text-red-700">Last {status.lastSync.type} sync failed</p>}
          </div>
          <Link href="/dashboard/daraz/products" className="flex items-center justify-between rounded-xl bg-slate-50 p-3 hover:bg-slate-100">
            <span>
              <span className="block text-xs text-slate-500">Products</span>
              <span className="font-medium text-slate-900">{status.counts.products}</span>
            </span>
            <Package className="h-5 w-5 text-slate-400" aria-hidden="true" />
          </Link>
          <Link href="/dashboard/daraz/orders" className="flex items-center justify-between rounded-xl bg-slate-50 p-3 hover:bg-slate-100">
            <span>
              <span className="block text-xs text-slate-500">Orders</span>
              <span className="font-medium text-slate-900">{status.counts.orders}</span>
            </span>
            <ShoppingCart className="h-5 w-5 text-slate-400" aria-hidden="true" />
          </Link>
        </div>
      )}
    </section>
  );
}
