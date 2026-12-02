"use client";

import { useCallback, useEffect, useState } from "react";
import { Ban, ChevronLeft, ChevronRight, PackageCheck, Truck, X } from "lucide-react";
import { api, MockBadge, NotConnected, rupees, SkeletonRows, StatusBadge, useToasts } from "@/components/dashboard/daraz/ui";

const LIMIT = 15;
const TABS = [
  ["all", "All"],
  ["pending", "Pending"],
  ["packed", "Packed"],
  ["ready_to_ship", "Ready to ship"],
  ["shipped", "Shipped"],
  ["delivered", "Delivered"],
  ["canceled", "Canceled"],
  ["returned", "Returned"],
];
const when = (value) => (value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");

// Order detail drawer: items and the actions the order's status allows.
function OrderDrawer({ orderId, onClose, onChanged, toast }) {
  const [state, setState] = useState({ order: null, reasons: [], error: null });
  const [busy, setBusy] = useState(null);
  const [reasonId, setReasonId] = useState("");

  useEffect(() => {
    let active = true;
    api(`/api/daraz/orders/${orderId}`).then((res) => {
      if (!active) return;
      setState(res.ok ? { order: res.data.order, reasons: res.data.cancelReasons || [], error: null } : { order: null, reasons: [], error: res.data.message || "Could not load the order." });
    });
    return () => {
      active = false;
    };
  }, [orderId]);

  const act = async (action, body = {}) => {
    setBusy(action);
    const res = await api(`/api/daraz/orders/${orderId}/${action}`, { method: "POST", body });
    setBusy(null);
    if (!res.ok) return toast("error", res.data.message || "That didn't work.");
    setState((s) => ({ ...s, order: res.data.order }));
    toast("success", action === "pack" ? "Order packed." : action === "rts" ? "Order marked ready to ship." : "Order cancelled.");
    onChanged();
  };

  const o = state.order;
  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true" aria-labelledby="order-drawer-title">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-slate-900/40" />
      <div className="relative flex h-full w-full max-w-md flex-col bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 id="order-drawer-title" className="text-lg font-semibold text-slate-900">Order {o?.orderNumber || orderId}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
          {!o && !state.error && <div className="h-40 animate-pulse rounded-xl bg-slate-100" aria-hidden="true" />}
          {o && (
            <div className="flex flex-col gap-4 text-sm">
              <dl className="grid grid-cols-2 gap-3">
                <div><dt className="text-xs text-slate-500">Status</dt><dd><StatusBadge status={o.status} /></dd></div>
                <div><dt className="text-xs text-slate-500">Placed</dt><dd>{when(o.createdAtDaraz)}</dd></div>
                <div><dt className="text-xs text-slate-500">Customer</dt><dd>{o.customerName || "—"}{o.city ? `, ${o.city}` : ""}</dd></div>
                <div><dt className="text-xs text-slate-500">Payment</dt><dd>{o.paymentMethod || "—"}</dd></div>
              </dl>
              <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {o.items.map((item) => (
                  <li key={item.orderItemId} className="flex items-start justify-between gap-3 px-3 py-2">
                    <span className="min-w-0">
                      <span className="line-clamp-2 text-slate-900">{item.name}</span>
                      <span className="block font-mono text-xs text-slate-500">{item.sku}</span>
                    </span>
                    <span className="text-right">
                      <span className="block whitespace-nowrap">{rupees(item.price)}</span>
                      <StatusBadge status={item.status} />
                    </span>
                  </li>
                ))}
              </ul>
              <p className="flex justify-between font-semibold text-slate-900"><span>Total</span><span>{rupees(o.price)}</span></p>
            </div>
          )}
        </div>
        {o && o.actions.length > 0 && (
          <div className="flex flex-col gap-2 border-t border-slate-200 px-5 py-4">
            <div className="flex flex-wrap gap-2">
              {o.actions.includes("pack") && (
                <button type="button" disabled={busy !== null} onClick={() => act("pack")} className="inline-flex items-center gap-1 rounded-xl bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-50">
                  <PackageCheck className="h-4 w-4" aria-hidden="true" /> {busy === "pack" ? "Packing…" : "Pack"}
                </button>
              )}
              {o.actions.includes("rts") && (
                <button type="button" disabled={busy !== null} onClick={() => act("rts")} className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50">
                  <Truck className="h-4 w-4" aria-hidden="true" /> {busy === "rts" ? "Saving…" : "Ready to ship"}
                </button>
              )}
            </div>
            {o.actions.includes("cancel") && (
              <div className="flex flex-wrap items-center gap-2">
                <select aria-label="Cancellation reason" value={reasonId} onChange={(e) => setReasonId(e.target.value)} className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
                  <option value="">Cancellation reason…</option>
                  {state.reasons.map((r) => (
                    <option key={r.id} value={r.id}>{r.label}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy !== null || !reasonId}
                  onClick={() => window.confirm("Cancel this order on Daraz?") && act("cancel", { reasonId: Number(reasonId) })}
                  className="inline-flex items-center gap-1 rounded-xl border border-red-200 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  <Ban className="h-4 w-4" aria-hidden="true" /> Cancel order
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function DarazOrdersPage() {
  const { toast, Toasts } = useToasts();
  const [tab, setTab] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [state, setState] = useState({ loading: true, data: null, notConnected: false, error: null });
  const [openId, setOpenId] = useState(null);
  const [mode, setMode] = useState(null);

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    const params = new URLSearchParams({ page: String(page), limit: String(LIMIT), status: tab, ...(from ? { from } : {}), ...(to ? { to } : {}) });
    const res = await api(`/api/daraz/orders?${params}`);
    if (res.status === 409 && res.data.code === "not_connected") return setState({ loading: false, data: null, notConnected: true, error: null });
    setState({ loading: false, data: res.ok ? res.data : null, notConnected: false, error: res.ok ? null : res.data.message || "Could not load orders." });
  }, [page, tab, from, to]);

  useEffect(() => {
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    api("/api/daraz/status").then((res) => res.ok && setMode(res.data.mode === "mock" || res.data.account?.isMock ? "mock" : "live"));
  }, []);

  const data = state.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / LIMIT)) : 1;
  const allCount = data ? Object.values(data.counts || {}).reduce((n, c) => n + c, 0) : null;

  return (
    <main className="flex min-h-screen flex-col gap-5 bg-slate-50 p-4 sm:p-6 lg:p-8">
      <div className="flex items-center gap-2">
        <h1 className="text-2xl font-bold text-slate-900">Daraz orders</h1>
        {mode === "mock" && <MockBadge />}
      </div>

      {state.notConnected ? (
        <NotConnected />
      ) : (
        <>
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
            <div role="tablist" aria-label="Order status" className="flex gap-1 overflow-x-auto">
              {TABS.map(([value, label]) => {
                const count = value === "all" ? allCount : data?.counts?.[value] || 0;
                return (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={tab === value}
                    onClick={() => {
                      setTab(value);
                      setPage(1);
                    }}
                    className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium ${tab === value ? "bg-orange-500 text-white" : "text-slate-600 hover:bg-slate-100"}`}
                  >
                    {label}
                    {count !== null && <span className={`ml-1 text-xs ${tab === value ? "text-orange-100" : "text-slate-400"}`}>{count}</span>}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
              <label className="flex items-center gap-2">
                From
                <input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className="rounded-lg border border-slate-300 px-2 py-1" />
              </label>
              <label className="flex items-center gap-2">
                To
                <input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className="rounded-lg border border-slate-300 px-2 py-1" />
              </label>
              {(from || to) && (
                <button type="button" onClick={() => { setFrom(""); setTo(""); setPage(1); }} className="text-sm text-orange-700 underline">
                  Clear dates
                </button>
              )}
            </div>
          </div>

          {state.error && (
            <p role="alert" className="flex items-center justify-between rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">
              {state.error}
              <button type="button" onClick={load} className="font-semibold underline">Retry</button>
            </p>
          )}

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-[760px] w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3">Order</th>
                  <th scope="col" className="px-4 py-3">Date</th>
                  <th scope="col" className="px-4 py-3">Customer</th>
                  <th scope="col" className="px-4 py-3">Items</th>
                  <th scope="col" className="px-4 py-3 text-right">Total</th>
                  <th scope="col" className="px-4 py-3">Payment</th>
                  <th scope="col" className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.loading && !data && <SkeletonRows rows={8} cols={7} />}
                {data?.orders.map((o) => (
                  <tr key={o.orderId} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenId(o.orderId)}>
                    <td className="px-4 py-3">
                      <button type="button" onClick={(e) => { e.stopPropagation(); setOpenId(o.orderId); }} className="font-medium text-orange-700 hover:underline">
                        {o.orderNumber || o.orderId}
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{when(o.createdAtDaraz)}</td>
                    <td className="px-4 py-3">{o.customerName || "—"}{o.city ? <span className="text-slate-500">, {o.city}</span> : null}</td>
                    <td className="max-w-xs truncate px-4 py-3" title={o.items.map((i) => i.name).join(", ")}>
                      {o.items[0]?.name || "—"}
                      {o.items.length > 1 ? <span className="text-slate-500"> +{o.items.length - 1}</span> : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">{rupees(o.price)}</td>
                    <td className="px-4 py-3">{o.paymentMethod || "—"}</td>
                    <td className="px-4 py-3"><StatusBadge status={o.status} /></td>
                  </tr>
                ))}
                {data && !data.orders.length && (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-slate-500">No orders here yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {data && data.total > LIMIT && (
            <nav aria-label="Pagination" className="flex items-center justify-between text-sm text-slate-600">
              <span>Page {page} of {pages} · {data.total} orders</span>
              <span className="flex gap-2">
                <button type="button" disabled={page <= 1} onClick={() => setPage((n) => n - 1)} aria-label="Previous page" className="rounded-lg border border-slate-200 bg-white p-1.5 disabled:opacity-40">
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <button type="button" disabled={page >= pages} onClick={() => setPage((n) => n + 1)} aria-label="Next page" className="rounded-lg border border-slate-200 bg-white p-1.5 disabled:opacity-40">
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </span>
            </nav>
          )}
        </>
      )}

      {openId && <OrderDrawer orderId={openId} toast={toast} onClose={() => setOpenId(null)} onChanged={load} />}
      <Toasts />
    </main>
  );
}
