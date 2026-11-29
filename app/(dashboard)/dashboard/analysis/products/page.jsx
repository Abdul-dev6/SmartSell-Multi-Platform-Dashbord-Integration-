"use client";

import Link from "next/link";
import { useState } from "react";
import useApiData from "@/components/dashboard/shared/useApiData";
import LoadState from "@/components/dashboard/shared/LoadState";
import { formatMoney } from "@/components/dashboard/shared/format";

const MARKETPLACE = { shopify: "Shopify", amazon: "Amazon" };

// Units, revenue and orders per product, Shopify and Amazon, for a period.
export default function ProductPerformancePage() {
  const [days, setDays] = useState(30);
  const [marketplace, setMarketplace] = useState("all");
  const { body, error, loading, reload } = useApiData(`/api/analytics/products?days=${days}`);
  const p = body?.data;
  const currency = p?.currency;
  const rows = (p?.products || []).filter((r) => marketplace === "all" || r.marketplace === marketplace);

  return (
    <main className="flex min-h-screen flex-col gap-5 bg-slate-50 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-center gap-3">
        <select aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
          <option value={365}>Last 12 months</option>
        </select>
        <select aria-label="Marketplace" value={marketplace} onChange={(e) => setMarketplace(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
          <option value="all">All marketplaces</option>
          <option value="shopify">Shopify</option>
          <option value="amazon">Amazon</option>
        </select>
        <p className="text-xs text-slate-500">Revenue = units × item price (before tax, shipping and order discounts). Cancelled orders excluded.</p>
      </div>

      <LoadState loading={loading && !p} error={error} onRetry={reload} />

      {p && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {Object.entries(p.byMarketplace).map(([m, t]) => (
              <div key={m} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
                <p className="text-sm text-slate-500">{MARKETPLACE[m]}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{formatMoney(t.revenue, currency)}</p>
                <p className="mt-1 text-xs text-slate-500">{t.units.toLocaleString()} units · {t.products} product{t.products === 1 ? "" : "s"} sold</p>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3">#</th>
                  <th scope="col" className="px-4 py-3">Product</th>
                  <th scope="col" className="px-4 py-3">Marketplace</th>
                  <th scope="col" className="px-4 py-3 text-right">Units</th>
                  <th scope="col" className="px-4 py-3 text-right">Orders</th>
                  <th scope="col" className="px-4 py-3 text-right">Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r, i) => (
                  <tr key={`${r.marketplace}:${r.key}`}>
                    <td className="px-4 py-3 text-slate-400">{i + 1}</td>
                    <td className="px-4 py-3">
                      {r.productId ? (
                        <Link href={`/dashboard/ecommerce/product/${r.productId}/edit`} className="font-medium text-indigo-700 hover:underline">{r.title}</Link>
                      ) : (
                        <span>{r.title}</span>
                      )}
                      {r.sku && <span className="block font-mono text-xs text-slate-500">{r.sku}</span>}
                    </td>
                    <td className="px-4 py-3">{MARKETPLACE[r.marketplace]}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.units.toLocaleString()}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.orders.toLocaleString()}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatMoney(r.revenue, currency)}</td>
                  </tr>
                ))}
                {!rows.length && (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">No products sold in this period.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {p.totalProducts > p.products.length && <p className="text-xs text-slate-500">Showing the top {p.products.length} of {p.totalProducts} products.</p>}
        </>
      )}
    </main>
  );
}
