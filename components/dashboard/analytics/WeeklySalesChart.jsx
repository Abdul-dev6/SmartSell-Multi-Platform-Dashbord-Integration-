"use client";

import { useState } from "react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from "recharts";
import useApiData from "@/components/dashboard/shared/useApiData";
import LoadState from "@/components/dashboard/shared/LoadState";
import { formatMoney } from "@/components/dashboard/shared/format";

// Weekly revenue (Monday–Sunday), Shopify and Amazon stacked.
export default function WeeklySalesChart() {
  const [weeks, setWeeks] = useState(12);
  const { body, error, loading, reload } = useApiData(`/api/analytics/weekly?weeks=${weeks}`);
  const data = body?.data;
  const currency = data?.currency;
  const hasData = data?.weeks?.some((w) => w.revenue > 0);

  return (
    <section aria-labelledby="weekly-heading" className="rounded-2xl bg-white p-5 shadow-sm">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 id="weekly-heading" className="text-xl font-bold text-gray-800">Weekly Sales</h3>
          <p className="text-xs text-slate-500">
            Revenue per week (Monday–Sunday{data?.timezone ? `, ${data.timezone}` : ""}), Shopify and Amazon
            {data?.thisWeek ? ` · This week: ${formatMoney(data.thisWeek.revenue, currency)} from ${data.thisWeek.orders} order${data.thisWeek.orders === 1 ? "" : "s"}` : ""}
            {typeof data?.change === "number" ? ` (${data.change > 0 ? "+" : ""}${data.change}% vs last week)` : ""}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          Show
          <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm">
            <option value={8}>8 weeks</option>
            <option value={12}>12 weeks</option>
            <option value={26}>26 weeks</option>
            <option value={52}>52 weeks</option>
          </select>
        </label>
      </div>
      <LoadState loading={loading && !data} error={error} onRetry={reload} />
      {data && !hasData && <p className="py-10 text-center text-sm text-slate-500">No sales in these weeks yet.</p>}
      {data && hasData && (
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.weeks} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis tickFormatter={(v) => formatMoney(v, currency, { compact: true })} tick={{ fontSize: 11 }} width={64} />
              <Tooltip formatter={(v, name) => [formatMoney(v, currency), name]} labelFormatter={(l) => `Week of ${l}`} />
              <Legend />
              <Bar dataKey="shopify" name="Shopify" stackId="sales" fill="#6366f1" />
              <Bar dataKey="amazon" name="Amazon" stackId="sales" fill="#f59e0b" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
