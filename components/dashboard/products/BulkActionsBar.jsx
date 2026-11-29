"use client";

import { useState } from "react";
import Link from "next/link";

// Shown when Shopify products are selected: set status for all of them, or
// delete them (after a confirmation). Results are listed per product.
export default function BulkActionsBar({ selectedIds, titles, onDone, onClear }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  // Sales channels panel: null (closed) | { loading } | { available, publications, missingScopes } | { error }
  const [channels, setChannels] = useState(null);
  const [chosen, setChosen] = useState(() => new Set());
  const count = selectedIds.size;

  const openChannels = async () => {
    if (channels) {
      setChannels(null);
      return;
    }
    setChannels({ loading: true });
    setChosen(new Set());
    try {
      const response = await fetch("/api/shopify/options/publications", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      setChannels(response.ok ? data : { error: data.message || "Could not load sales channels." });
    } catch {
      setChannels({ error: "Could not reach the server." });
    }
  };
  const toggleChannel = (id) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  if (!count && !result) return null;

  const run = async (payload, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setResult(null);
    try {
      const response = await fetch("/api/products/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [...selectedIds], ...payload }),
      });
      const data = await response.json().catch(() => ({}));
      if (!data.results) {
        setResult({ error: data.message || "That didn't work. Please try again." });
      } else {
        setResult({ succeeded: data.succeeded, failures: data.results.filter((r) => !r.ok) });
        onClear();
        await onDone?.();
      }
    } catch {
      setResult({ error: "Could not reach the server. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  };

  const button = "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";
  return (
    <div className="sticky top-2 z-20 mt-6 rounded-2xl border border-indigo-200 bg-indigo-50 p-3 shadow-sm">
      {count > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-2 text-sm font-medium text-indigo-900">{count} product{count === 1 ? "" : "s"} selected</span>
          <button type="button" disabled={busy} onClick={() => run({ action: "status", status: "active" })} className={button}>Set Active</button>
          <button type="button" disabled={busy} onClick={() => run({ action: "status", status: "draft" })} className={button}>Set Draft</button>
          <button type="button" disabled={busy} onClick={() => run({ action: "status", status: "archived" })} className={button}>Archive</button>
          <button
            type="button"
            disabled={busy}
            onClick={() => run({ action: "delete", confirm: true }, `Delete ${count} product${count === 1 ? "" : "s"} from Shopify? This can't be undone.`)}
            className="rounded-lg bg-red-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50"
          >
            Delete
          </button>
          <button type="button" disabled={busy} onClick={openChannels} aria-expanded={Boolean(channels)} className={button}>Sales channels…</button>
          {count === 1 && (
            <Link href={`/dashboard/ecommerce/amazon?tab=listings&fromProduct=${[...selectedIds][0]}`} className={button}>
              Also list on Amazon
            </Link>
          )}
          <button type="button" disabled={busy} onClick={onClear} className="ml-auto text-sm text-indigo-800 underline">Clear selection</button>
          {busy && <span role="status" className="text-sm text-indigo-900">Working…</span>}
        </div>
      )}
      {count > 0 && channels && (
        <div className="mt-3 rounded-xl border border-indigo-200 bg-white p-3 text-sm">
          {channels.loading && <p role="status" className="text-slate-500">Loading sales channels…</p>}
          {channels.error && <p role="alert" className="text-red-800">{channels.error}</p>}
          {channels.available === false && (
            <p className="text-amber-800">
              This store hasn&apos;t granted SmartSell the sales channel permissions yet ({(channels.missingScopes || []).join(", ")}).
              Reconnect the store on the <Link href="/dashboard/ecommerce/integration" className="font-semibold underline">Integrations</Link> page so Shopify asks for them, then try again.
            </p>
          )}
          {channels.available && (
            <>
              <p className="mb-2 text-slate-600">Choose channels. Publishing adds them and unpublishing removes them; the products&apos; other channels stay as they are.</p>
              <div className="flex flex-wrap gap-3">
                {(channels.publications || []).map((p) => (
                  <label key={p.id} className="flex items-center gap-1.5">
                    <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={chosen.has(p.id)} onChange={() => toggleChannel(p.id)} />
                    {p.name}
                  </label>
                ))}
                {!channels.publications?.length && <span className="text-slate-500">No sales channels found in this store.</span>}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={busy || !chosen.size} onClick={() => run({ action: "publish", publicationIds: [...chosen] })} className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-700 disabled:opacity-50">
                  Publish to selected channels
                </button>
                <button type="button" disabled={busy || !chosen.size} onClick={() => run({ action: "unpublish", publicationIds: [...chosen] })} className={button}>
                  Unpublish from selected channels
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {result && (
        <div role="status" className="mt-2 text-sm">
          {result.error ? (
            <p className="text-red-800">{result.error}</p>
          ) : (
            <>
              <p className="text-indigo-900">{result.succeeded} product{result.succeeded === 1 ? "" : "s"} updated.</p>
              {result.failures.length > 0 && (
                <ul className="mt-1 list-disc pl-5 text-red-800">
                  {result.failures.map((f) => (
                    <li key={f.id}>{titles.get(f.id) || "A product"}: {f.message}</li>
                  ))}
                </ul>
              )}
            </>
          )}
          <button type="button" onClick={() => setResult(null)} className="mt-1 text-xs text-slate-500 underline">Dismiss</button>
        </div>
      )}
    </div>
  );
}
