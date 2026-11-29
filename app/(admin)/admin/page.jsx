import { guardAdminPage } from "@/components/admin/guard";
import { MARKETPLACE_LABELS } from "@/components/admin/format";
import { getOverview } from "@/lib/admin/overview";

export const dynamic = "force-dynamic";

function Stat({ label, value, hint }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export default async function AdminOverviewPage() {
  const { denied } = await guardAdminPage("/admin");
  if (denied) return denied;

  const o = await getOverview();
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold text-slate-900">Overview</h1>

      <section aria-labelledby="users-heading" className="flex flex-col gap-3">
        <h2 id="users-heading" className="text-sm font-semibold uppercase tracking-wide text-slate-500">Users</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Total users" value={o.totalUsers} />
          <Stat label="New signups" value={o.signups.last7Days} hint="Last 7 days" />
          <Stat label="New signups" value={o.signups.last30Days} hint="Last 30 days" />
          <Stat label="Suspended" value={o.suspendedUsers} />
        </div>
      </section>

      <section aria-labelledby="stores-heading" className="flex flex-col gap-3">
        <h2 id="stores-heading" className="text-sm font-semibold uppercase tracking-wide text-slate-500">Connected stores</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {Object.entries(o.connectedStores).map(([marketplace, count]) => (
            <Stat key={marketplace} label={MARKETPLACE_LABELS[marketplace] || marketplace} value={count} />
          ))}
        </div>
      </section>

      <section aria-labelledby="failures-heading" className="flex flex-col gap-3">
        <h2 id="failures-heading" className="text-sm font-semibold uppercase tracking-wide text-slate-500">Last 24 hours</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Failed syncs" value={o.last24Hours.failedSyncs} hint="Includes partly failed" />
          <Stat label="Failed webhooks" value={o.last24Hours.failedWebhooks} />
        </div>
      </section>
    </div>
  );
}
