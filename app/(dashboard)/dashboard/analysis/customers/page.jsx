"use client";

import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import useApiData from "@/components/dashboard/shared/useApiData";
import LoadState from "@/components/dashboard/shared/LoadState";
import { formatMoney } from "@/components/dashboard/shared/format";

function Stat({ label, value, hint }) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

// Customer insights from Shopify orders. Amazon orders carry no buyer data,
// so they are not part of this page.
export default function CustomersPage() {
  const { body, error, loading, reload } = useApiData("/api/analytics/customers");
  const c = body?.data;
  const currency = c?.currency;

  return (
    <main className="flex min-h-screen flex-col gap-5 bg-slate-50 p-4 sm:p-6 lg:p-8">
      <p className="text-xs text-slate-500">
        From your Shopify orders (cancelled and voided orders excluded). Customers are matched by email address. Amazon
        orders are not included: SmartSell does not store Amazon buyer data.
      </p>
      <LoadState loading={loading && !c} error={error} onRetry={reload} />
      {c && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Customers" value={c.customers.toLocaleString()} hint={c.guestOrders ? `+ ${c.guestOrders} order${c.guestOrders === 1 ? "" : "s"} without customer details` : null} />
            <Stat label="Repeat rate" value={c.repeatRate === null ? "—" : `${c.repeatRate}%`} hint={`${c.returningCustomers} ordered more than once`} />
            <Stat label="Orders per customer" value={c.averageOrdersPerCustomer ?? "—"} />
            <Stat label="Spend per customer" value={formatMoney(c.averageSpendPerCustomer, currency)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Stat label="New customers" value={c.last30Days.newCustomers} hint="First order in the last 30 days" />
            <Stat label="Returning customers" value={c.last30Days.returningCustomers} hint="Ordered again in the last 30 days" />
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <section aria-labelledby="top-heading" className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <h2 id="top-heading" className="mb-3 text-base font-semibold text-slate-900">Top customers by spend</h2>
              {c.topCustomers.length ? (
                <table className="min-w-full text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-slate-500">
                    <tr><th scope="col" className="py-2">Customer</th><th scope="col" className="py-2 text-right">Orders</th><th scope="col" className="py-2 text-right">Spend</th><th scope="col" className="py-2 text-right">Last order</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {c.topCustomers.map((t, i) => (
                      <tr key={i}>
                        <td className="py-2">{t.name}</td>
                        <td className="py-2 text-right">{t.orders}</td>
                        <td className="py-2 text-right">{formatMoney(t.spend, currency)}</td>
                        <td className="py-2 text-right text-slate-500">{t.lastOrderAt ? new Date(t.lastOrderAt).toLocaleDateString() : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-sm text-slate-500">No customer orders yet.</p>
              )}
            </section>

            <section aria-labelledby="weekday-heading" className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <h2 id="weekday-heading" className="text-base font-semibold text-slate-900">Orders by day of the week</h2>
              <p className="mb-3 text-xs text-slate-500">When your customers buy (store time zone)</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={c.byWeekday}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="day" tick={{ fontSize: 12 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} width={32} />
                    <Tooltip formatter={(v) => [v, "Orders"]} />
                    <Bar dataKey="orders" fill="#6366f1" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>
        </>
      )}
    </main>
  );
}
