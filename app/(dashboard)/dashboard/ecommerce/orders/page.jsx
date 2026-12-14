"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import useApiData from "@/components/dashboard/shared/useApiData";
import LoadState from "@/components/dashboard/shared/LoadState";
import { formatMoney } from "@/components/dashboard/shared/format";

const STATUS = {
  unfulfilled: ["Unfulfilled", "bg-amber-50 text-amber-800"],
  partial: ["Partially fulfilled", "bg-sky-50 text-sky-800"],
  fulfilled: ["Fulfilled", "bg-emerald-50 text-emerald-800"],
  restocked: ["Restocked", "bg-slate-100 text-slate-700"],
  cancelled: ["Cancelled", "bg-red-50 text-red-700"],
  returned: ["Returned", "bg-slate-100 text-slate-700"],
  failed: ["Delivery failed", "bg-red-50 text-red-700"],
};
const MARKETPLACE = { shopify: "Shopify", amazon: "Amazon", daraz: "Daraz" };

// Marketplace name, with a "Demo" tag for orders of a Daraz demo (mock) shop.
function MarketplaceName({ order }) {
  return (
    <>
      {MARKETPLACE[order.marketplace]}
      {order.isMock && (
        <span className="ml-1.5 rounded-md bg-violet-50 px-1.5 py-0.5 text-xs font-medium text-violet-700" title="Sample order from the Daraz demo shop">
          Demo
        </span>
      )}
    </>
  );
}
const fieldClass = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm";

const formatDate = (value) => (value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");

function StatusBadge({ status }) {
  const [label, tone] = STATUS[status] || STATUS.unfulfilled;
  return <span className={`inline-block whitespace-nowrap rounded-lg px-2 py-0.5 text-xs font-medium ${tone}`}>{label}</span>;
}

// Order details in a dialog, loaded when opened.
function OrderDialog({ target, onClose }) {
  const dialogRef = useRef(null);
  const url = target ? `/api/orders/${target.id}?marketplace=${target.marketplace}` : null;
  const [state, setState] = useState({ order: null, error: null });

  useEffect(() => {
    if (!url) return;
    dialogRef.current?.showModal();
    const controller = new AbortController();
    fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        setState(r.ok ? { order: body.order, error: null } : { order: null, error: body.message || "Could not load the order." });
      })
      .catch((e) => {
        if (e.name !== "AbortError") setState({ order: null, error: "Could not reach the server." });
      });
    return () => controller.abort();
  }, [url]);

  const close = () => {
    dialogRef.current?.close();
    setState({ order: null, error: null });
    onClose();
  };
  const o = state.order;

  return (
    <dialog ref={dialogRef} onClose={close} aria-labelledby="order-title" className="w-full max-w-2xl rounded-2xl p-0 backdrop:bg-slate-900/40">
      <div className="flex flex-col gap-4 p-6">
        <div className="flex items-start justify-between gap-4">
          <h2 id="order-title" className="text-lg font-semibold text-slate-900">
            {o ? <><MarketplaceName order={o} /> order {o.number}</> : "Order"}
          </h2>
          <button type="button" onClick={close} className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100">
            Close
          </button>
        </div>
        {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
        {!o && !state.error && <p className="text-sm text-slate-500">Loading…</p>}
        {o && (
          <>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-slate-500">Date</dt><dd>{formatDate(o.date)}</dd></div>
              <div><dt className="text-xs text-slate-500">Status</dt><dd><StatusBadge status={o.status} /></dd></div>
              <div><dt className="text-xs text-slate-500">Payment</dt><dd className="capitalize">{o.paymentStatus?.replaceAll("_", " ") || "—"}</dd></div>
              {o.marketplace === "shopify" && (
                <div className="col-span-2"><dt className="text-xs text-slate-500">Customer</dt><dd>{o.customer || "—"}{o.customerEmail ? ` · ${o.customerEmail}` : ""}</dd></div>
              )}
              {o.marketplace === "amazon" && (
                <div><dt className="text-xs text-slate-500">Fulfilled by</dt><dd>{o.fulfilledBy === "AMAZON" ? "Amazon (FBA)" : o.fulfilledBy === "MERCHANT" ? "You" : "—"}</dd></div>
              )}
              {o.marketplace === "daraz" && (
                <div><dt className="text-xs text-slate-500">Customer</dt><dd>{o.customer || "—"}</dd></div>
              )}
            </dl>
            {o.marketplace === "daraz" && (
              <p className="text-sm text-slate-600">
                To pack, ship or cancel this order, open the{" "}
                <Link href="/dashboard/daraz/orders" className="font-medium text-indigo-700 hover:underline">Daraz orders page</Link>.
              </p>
            )}
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <tr><th scope="col" className="px-3 py-2">Item</th><th scope="col" className="px-3 py-2">SKU</th><th scope="col" className="px-3 py-2 text-right">Qty</th><th scope="col" className="px-3 py-2 text-right">Price</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {o.lineItems.map((l, i) => (
                    <tr key={i}>
                      <td className="px-3 py-2">{l.title || "—"}{l.variant ? <span className="text-slate-500"> · {l.variant}</span> : null}{l.cancelled ? <span className="text-red-700"> (cancelled)</span> : null}</td>
                      <td className="px-3 py-2 font-mono text-xs">{l.sku || l.asin || "—"}</td>
                      <td className="px-3 py-2 text-right">{l.quantity}</td>
                      <td className="px-3 py-2 text-right">{formatMoney(l.price, o.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="ml-auto grid w-full max-w-xs grid-cols-2 gap-1 text-sm">
              {o.subtotal !== undefined && o.subtotal !== null && (<><dt className="text-slate-500">Subtotal</dt><dd className="text-right">{formatMoney(o.subtotal, o.currency)}</dd></>)}
              {o.discounts ? (<><dt className="text-slate-500">Discounts</dt><dd className="text-right">−{formatMoney(o.discounts, o.currency)}</dd></>) : null}
              {o.tax !== undefined && o.tax !== null && (<><dt className="text-slate-500">Tax</dt><dd className="text-right">{formatMoney(o.tax, o.currency)}</dd></>)}
              <dt className="font-semibold text-slate-900">Total</dt><dd className="text-right font-semibold">{formatMoney(o.total, o.currency)}</dd>
              {o.fees !== undefined && o.fees !== null && (<><dt className="text-slate-500">Shopify fees</dt><dd className="text-right">{formatMoney(o.fees, o.currency)}</dd></>)}
            </dl>
          </>
        )}
      </div>
    </dialog>
  );
}

export default function OrdersPage() {
  const [filters, setFilters] = useState({ q: "", marketplace: "all", status: "all", from: "", to: "" });
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState(null);
  const set = (key) => (e) => {
    setFilters((prev) => ({ ...prev, [key]: e.target.value }));
    setPage(1);
  };

  const params = new URLSearchParams({ page: String(page), limit: "25" });
  for (const [k, v] of Object.entries(filters)) if (v && v !== "all") params.set(k, v.trim());
  const { body, error, loading, reload } = useApiData(`/api/orders?${params}`);
  const orders = body?.orders || [];
  const total = body?.total || 0;
  const pages = Math.max(1, Math.ceil(total / 25));

  return (
    <main className="flex min-h-screen flex-col gap-5 bg-slate-50 p-4 sm:p-6 lg:p-8">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <input aria-label="Search orders" placeholder="Order number, product, SKU or customer" value={filters.q} onChange={set("q")} maxLength={100} className={`${fieldClass} lg:col-span-2`} />
          <select aria-label="Marketplace" value={filters.marketplace} onChange={set("marketplace")} className={fieldClass}>
            <option value="all">All marketplaces</option>
            <option value="shopify">Shopify</option>
            <option value="amazon">Amazon</option>
            <option value="daraz">Daraz</option>
          </select>
          <select aria-label="Status" value={filters.status} onChange={set("status")} className={fieldClass}>
            <option value="all">All statuses</option>
            <option value="unfulfilled">Unfulfilled</option>
            <option value="partial">Partially fulfilled</option>
            <option value="fulfilled">Fulfilled</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <label className="flex items-center gap-2 text-xs text-slate-500">From<input type="date" value={filters.from} onChange={set("from")} className={fieldClass} /></label>
          <label className="flex items-center gap-2 text-xs text-slate-500">To<input type="date" value={filters.to} onChange={set("to")} className={fieldClass} /></label>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          {total.toLocaleString()} order{total === 1 ? "" : "s"}
          {body?.counts
            ? ` · Shopify ${body.counts.shopify.toLocaleString()} · Amazon ${body.counts.amazon.toLocaleString()} · Daraz ${(body.counts.daraz ?? 0).toLocaleString()}`
            : ""}
        </p>
      </div>

      <LoadState loading={loading && !body} error={error} empty={!loading && !error && !orders.length} emptyText="No orders match these filters." onRetry={reload} />

      {orders.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th scope="col" className="px-4 py-3">Order</th>
                <th scope="col" className="px-4 py-3">Date</th>
                <th scope="col" className="px-4 py-3">Marketplace</th>
                <th scope="col" className="px-4 py-3">Customer</th>
                <th scope="col" className="px-4 py-3">Items</th>
                <th scope="col" className="px-4 py-3 text-right">Total</th>
                <th scope="col" className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {orders.map((o) => (
                <tr key={`${o.marketplace}:${o.id}`} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <button type="button" onClick={() => setTarget({ id: o.id, marketplace: o.marketplace })} className="font-medium text-indigo-700 hover:underline">
                      {o.number}
                    </button>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">{formatDate(o.date)}</td>
                  <td className="whitespace-nowrap px-4 py-3"><MarketplaceName order={o} /></td>
                  <td className="px-4 py-3">{o.customer || "—"}</td>
                  <td className="max-w-xs truncate px-4 py-3" title={o.firstItem || ""}>
                    {o.firstItem || "—"}{o.lineCount > 1 ? <span className="text-slate-500"> +{o.lineCount - 1} more</span> : null}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">{formatMoney(o.total, o.currency)}</td>
                  <td className="px-4 py-3"><StatusBadge status={o.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {total > 25 && (
        <nav aria-label="Pagination" className="flex items-center justify-between text-sm text-slate-600">
          <span>Page {page} of {pages}</span>
          <span className="flex gap-2">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 disabled:opacity-40">Previous</button>
            <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 disabled:opacity-40">Next</button>
          </span>
        </nav>
      )}

      <OrderDialog target={target} onClose={() => setTarget(null)} />
    </main>
  );
}
