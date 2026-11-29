import Link from "next/link";
import { notFound } from "next/navigation";
import { guardAdminPage, requestIp } from "@/components/admin/guard";
import SuspendControl from "@/components/admin/SuspendControl";
import DeleteUserControl from "@/components/admin/DeleteUserControl";
import { ERROR_TYPE_LABELS, formatDate, MARKETPLACE_LABELS } from "@/components/admin/format";
import { getUserDetail } from "@/lib/admin/users";
import { AdminInputError, parseObjectId } from "@/lib/admin/validate";

export const dynamic = "force-dynamic";

function Field({ label, children }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-900">{children}</dd>
    </div>
  );
}

export default async function AdminUserDetailPage({ params }) {
  const { id } = await params;
  const { admin, denied } = await guardAdminPage(`/admin/users/${encodeURIComponent(id)}`);
  if (denied) return denied;

  let userId;
  try {
    userId = parseObjectId(id);
  } catch (error) {
    if (error instanceof AdminInputError) notFound();
    throw error;
  }
  // Writes the "user.view" audit entry.
  const user = await getUserDetail(userId, { admin, ip: await requestIp() });
  if (!user) notFound();

  const isSelf = user.id === String(admin._id);
  const disabledReason = isSelf
    ? "You can't suspend your own account."
    : user.role === "admin"
      ? "Admins can't be suspended. Remove the admin role with scripts/set-admin.js first."
      : user.status === "deleting"
        ? "This account is being deleted."
        : null;
  const deleteDisabledReason = isSelf
    ? "You can't delete your own account from the Admin Console."
    : user.role === "admin"
      ? "Admins can't be deleted. Remove the admin role with scripts/set-admin.js first."
      : null;
  const STATUS = { active: ["Active", "text-emerald-700"], suspended: ["Suspended", "font-medium text-red-700"], deleting: ["Being deleted", "font-medium text-amber-700"] };
  const [statusLabel, statusClass] = STATUS[user.status] || STATUS.active;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/users" className="text-sm text-indigo-700 hover:underline">← Users</Link>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">{user.name || user.email}</h1>
      </div>

      <section aria-labelledby="account-heading" className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 id="account-heading" className="mb-4 text-sm font-semibold uppercase tracking-wide text-slate-500">Account</h2>
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Email">{user.email}</Field>
          <Field label="Name">{user.name || "—"}</Field>
          <Field label="User id"><code className="text-xs">{user.id}</code></Field>
          <Field label="Signed up">{formatDate(user.signupAt)}</Field>
          <Field label="Last login">{formatDate(user.lastLoginAt)}</Field>
          <Field label="Sign-in method">{user.signInMethod === "password" ? "Password" : "Google or GitHub"}</Field>
          <Field label="Role"><span className="capitalize">{user.role}</span></Field>
          <Field label="Status">
            <span className={statusClass}>{statusLabel}</span>
          </Field>
          {user.status === "suspended" && (
            <>
              <Field label="Suspended">{formatDate(user.suspendedAt)}</Field>
              <Field label="Reason">{user.suspendedReason || "—"}</Field>
            </>
          )}
        </dl>
        <div className="mt-5 border-t border-slate-100 pt-4">
          <SuspendControl userId={user.id} status={user.status} disabledReason={disabledReason} />
        </div>
      </section>

      <section aria-labelledby="connections-heading" className="flex flex-col gap-3">
        <h2 id="connections-heading" className="text-sm font-semibold uppercase tracking-wide text-slate-500">Connections</h2>
        {!user.connections.length && <p className="text-sm text-slate-500">No marketplace connections.</p>}
        {user.connections.map((c, i) => (
          <div key={i} className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-baseline gap-2">
              <h3 className="font-semibold text-slate-900">{MARKETPLACE_LABELS[c.marketplace] || c.marketplace}</h3>
              {c.environment && <span className="text-xs text-slate-500">{c.environment}</span>}
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{c.status || "unknown"}</span>
            </div>
            <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Connected">{formatDate(c.connectedAt)}</Field>
              {c.disconnectedAt && <Field label="Disconnected">{formatDate(c.disconnectedAt)}</Field>}
              <Field label="Last sync">{formatDate(c.lastSyncAt)}</Field>
              {c.lastSyncStatus && <Field label="Last sync result"><span className="capitalize">{c.lastSyncStatus}</span></Field>}
              {c.marketplace === "amazon" && <Field label="Last full success">{formatDate(c.lastSuccessfulSyncAt)}</Field>}
            </dl>
            <div className="mt-4">
              <h4 className="text-xs uppercase tracking-wide text-slate-500">Recent sync errors</h4>
              {c.recentErrors.length ? (
                <ul className="mt-2 divide-y divide-slate-100 text-sm">
                  {c.recentErrors.map((e, j) => (
                    <li key={j} className="flex flex-wrap justify-between gap-2 py-1.5">
                      <span>
                        {ERROR_TYPE_LABELS[e.errorType] || e.errorType}
                        <span className="text-slate-500"> · {e.kind}{e.outcome === "partial" ? " (partial)" : ""}</span>
                      </span>
                      <span className="whitespace-nowrap text-slate-500">{formatDate(e.at)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-slate-500">None in the last 30 days.</p>
              )}
            </div>
          </div>
        ))}
      </section>

      <DeleteUserControl userId={user.id} email={user.email} disabledReason={deleteDisabledReason} />
    </div>
  );
}
