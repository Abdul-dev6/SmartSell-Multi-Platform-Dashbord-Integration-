"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, ImageOff, Pencil, Plus, Save, Search, Trash2 } from "lucide-react";
import ProductForm from "@/components/dashboard/daraz/ProductForm";
import { api, LOW_STOCK, MockBadge, NotConnected, rupees, SkeletonRows, StatusBadge, useDebounced, useToasts } from "@/components/dashboard/daraz/ui";

const LIMIT = 10;
const STATUSES = [
  ["all", "All statuses"],
  ["active", "Active"],
  ["inactive", "Inactive"],
  ["pending", "Pending"],
  ["rejected", "Rejected"],
];

function priceRange(skus) {
  const prices = skus.map((s) => s.specialPrice || s.price).filter((n) => typeof n === "number");
  if (!prices.length) return "—";
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max ? rupees(min) : `${rupees(min)} – ${rupees(max)}`;
}

// Inline price/stock editor for one product's variants.
function PriceStockEditor({ product, onSaved, toast }) {
  const [rows, setRows] = useState(() => product.skus.map((s) => ({ sellerSku: s.sellerSku, label: [s.color, s.size].filter(Boolean).join(" / "), price: String(s.price ?? ""), quantity: String(s.quantity ?? "") })));
  const [busy, setBusy] = useState(false);
  const set = (i, key) => (e) => setRows((r) => r.map((row, j) => (j === i ? { ...row, [key]: e.target.value } : row)));

  const save = async () => {
    setBusy(true);
    const changed = rows
      .map((row, i) => {
        const before = product.skus[i];
        const out = { sellerSku: row.sellerSku };
        if (row.price !== "" && Number(row.price) !== before.price) out.price = row.price;
        if (row.quantity !== "" && Number(row.quantity) !== before.quantity) out.quantity = row.quantity;
        return out;
      })
      .filter((c) => c.price !== undefined || c.quantity !== undefined);
    if (!changed.length) {
      setBusy(false);
      toast("info", "Nothing changed.");
      return;
    }
    const res = await api(`/api/daraz/products/${product.itemId}/price-stock`, { method: "PATCH", body: { skus: changed } });
    setBusy(false);
    if (!res.ok) return toast("error", res.data.message || "Could not save prices and stock.");
    toast(res.status === 202 ? "error" : "success", res.status === 202 ? res.data.message : "Prices and stock saved.");
    onSaved(res.data.product);
  };

  return (
    <div className="flex flex-col gap-2 bg-orange-50/40 px-4 py-3">
      {rows.map((row, i) => (
        <div key={row.sellerSku} className="grid grid-cols-2 items-center gap-2 text-sm sm:grid-cols-[2fr_1fr_1fr]">
          <span className="col-span-2 truncate font-mono text-xs text-slate-600 sm:col-span-1">
            {row.sellerSku}
            {row.label ? <span className="font-sans text-slate-500"> · {row.label}</span> : null}
          </span>
          <label className="flex items-center gap-1 text-xs text-slate-500">
            Rs
            <input aria-label={`Price for ${row.sellerSku}`} type="number" min="0" step="0.01" value={row.price} onChange={set(i, "price")} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm" />
          </label>
          <label className="flex items-center gap-1 text-xs text-slate-500">
            Stock
            <input aria-label={`Stock for ${row.sellerSku}`} type="number" min="0" step="1" value={row.quantity} onChange={set(i, "quantity")} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm" />
          </label>
        </div>
      ))}
      <div>
        <button type="button" disabled={busy} onClick={save} className="inline-flex items-center gap-1 rounded-lg bg-orange-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-50">
          <Save className="h-4 w-4" aria-hidden="true" /> {busy ? "Saving…" : "Save prices & stock"}
        </button>
      </div>
    </div>
  );
}

export default function DarazProductsPage() {
  const { toast, Toasts } = useToasts();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [state, setState] = useState({ loading: true, data: null, notConnected: false, error: null });
  const [expanded, setExpanded] = useState(null);
  const [form, setForm] = useState(null); // null | { product: null | {...} }
  const [mode, setMode] = useState(null);
  const q = useDebounced(search);

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    const params = new URLSearchParams({ page: String(page), limit: String(LIMIT), status, ...(q ? { search: q } : {}) });
    const res = await api(`/api/daraz/products?${params}`);
    if (res.status === 409 && res.data.code === "not_connected") return setState({ loading: false, data: null, notConnected: true, error: null });
    setState({ loading: false, data: res.ok ? res.data : null, notConnected: false, error: res.ok ? null : res.data.message || "Could not load products." });
  }, [page, status, q]);

  useEffect(() => {
    // Deferred so the loading state isn't set synchronously inside the effect.
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    api("/api/daraz/status").then((res) => res.ok && setMode(res.data.mode === "mock" || res.data.account?.isMock ? "mock" : "live"));
  }, []);

  const replace = (product) =>
    setState((s) => ({ ...s, data: s.data ? { ...s.data, products: s.data.products.map((p) => (p.itemId === product.itemId ? product : p)) } : s.data }));

  const remove = async (product) => {
    if (!window.confirm(`Delete “${product.name}” from Daraz? All ${product.skus.length} variant(s) are removed. This can't be undone.`)) return;
    const res = await api(`/api/daraz/products/${product.itemId}`, { method: "DELETE" });
    if (!res.ok) return toast("error", res.data.message || "Could not delete the product.");
    toast("success", "Product deleted.");
    load();
  };

  const data = state.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / LIMIT)) : 1;

  return (
    <main className="flex min-h-screen flex-col gap-5 bg-slate-50 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-bold text-slate-900">Daraz products</h1>
          {mode === "mock" && <MockBadge />}
        </div>
        {!state.notConnected && (
          <button type="button" onClick={() => setForm({ product: null })} className="inline-flex items-center gap-1 rounded-xl bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600">
            <Plus className="h-4 w-4" aria-hidden="true" /> Add product
          </button>
        )}
      </div>

      {state.notConnected ? (
        <NotConnected />
      ) : (
        <>
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row">
            <label className="relative flex-1">
              <span className="sr-only">Search products</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                maxLength={100}
                placeholder="Search name, SKU or brand"
                className="w-full rounded-xl border border-slate-300 py-2 pl-9 pr-3 text-sm"
              />
            </label>
            <select
              aria-label="Status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {STATUSES.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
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
                  <th scope="col" className="px-4 py-3">Product</th>
                  <th scope="col" className="px-4 py-3">SKU</th>
                  <th scope="col" className="px-4 py-3">Price</th>
                  <th scope="col" className="px-4 py-3">Stock</th>
                  <th scope="col" className="px-4 py-3">Status</th>
                  <th scope="col" className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.loading && !data && <SkeletonRows rows={6} cols={6} />}
                {data?.products.map((p) => (
                  <Fragment key={p.itemId}>
                    <tr className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {p.images[0] ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={p.images[0]} alt="" className="h-11 w-11 shrink-0 rounded-lg bg-slate-100 object-cover" />
                          ) : (
                            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400">
                              <ImageOff className="h-5 w-5" aria-hidden="true" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="line-clamp-2 font-medium text-slate-900">{p.name}</p>
                            <p className="text-xs text-slate-500">
                              {p.brand || "No Brand"} · {p.skus.length} variant{p.skus.length === 1 ? "" : "s"}
                              {p.pendingSync && <span className="ml-1 font-medium text-amber-700" title={p.lastError || ""}>· waiting to sync</span>}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">
                        {p.skus[0]?.sellerSku}
                        {p.skus.length > 1 ? <span className="font-sans text-slate-400"> +{p.skus.length - 1}</span> : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">{priceRange(p.skus)}</td>
                      <td className="px-4 py-3">
                        <span className="tabular-nums">{p.stock}</span>
                        {p.skus.some((s) => (s.quantity ?? 0) <= LOW_STOCK) && (
                          <span className={`ml-2 rounded-md px-1.5 py-0.5 text-xs font-medium ${p.stock === 0 ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>
                            {p.stock === 0 ? "Out of stock" : "Low stock"}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3"><StatusBadge status={p.status} /></td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          <button type="button" onClick={() => setExpanded(expanded === p.itemId ? null : p.itemId)} aria-expanded={expanded === p.itemId} className="rounded-lg px-2 py-1 text-xs font-medium text-orange-700 hover:bg-orange-50">
                            Price & stock
                          </button>
                          <button type="button" onClick={() => setForm({ product: p })} aria-label={`Edit ${p.name}`} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button type="button" onClick={() => remove(p)} aria-label={`Delete ${p.name}`} className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700">
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {expanded === p.itemId && (
                      <tr>
                        <td colSpan={6} className="p-0">
                          <PriceStockEditor key={JSON.stringify(p.skus)} product={p} toast={toast} onSaved={replace} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
                {data && !data.products.length && (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center text-slate-500">
                      {q || status !== "all" ? "No products match these filters." : "No Daraz products yet. Add one, or run a sync from the Integrations page."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {data && data.total > LIMIT && (
            <nav aria-label="Pagination" className="flex items-center justify-between text-sm text-slate-600">
              <span>Page {page} of {pages} · {data.total} products</span>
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

      {form && (
        <ProductForm
          product={form.product}
          onClose={() => setForm(null)}
          onSaved={(product, editing) => {
            setForm(null);
            toast("success", editing ? "Product updated." : "Product added.");
            if (editing) replace(product);
            else load();
          }}
        />
      )}
      <Toasts />
    </main>
  );
}
