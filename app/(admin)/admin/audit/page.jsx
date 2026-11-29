import Link from "next/link";
import { guardAdminPage } from "@/components/admin/guard";
import Pagination from "@/components/admin/Pagination";
import { AUDIT_ACTION_LABELS, formatDate } from "@/components/admin/format";
import { listAudit } from "@/lib/admin/audit";
import { AdminInputError, parsePaging } from "@/lib/admin/validate";

export const dynamic = "force-dynamic";

const first = (v) => (Array.isArray(v) ? v[0] : v);

export default async function AdminAuditPage({ searchParams }) {
  const { denied } = await guardAdminPage("/admin/audit");
  if (denied) return denied;

  const sp = await searchParams;
  let paging = { page: 1, limit: 50 };
  try {
    paging = parsePaging({ page: first(sp.page) }, { defaultLimit: 50 });
  } catch (error) {
    if (!(error instanceof AdminInputError)) throw error;
  }
  const data = await listAudit(paging);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Audit log</h1>
        <p className="mt-1 text-sm text-slate-600">Every admin action and user-detail view. Entries can&apos;t be edited or deleted.</p>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th scope="col" className="px-4 py-3">Time</th>
              <th scope="col" className="px-4 py-3">Admin</th>
              <th scope="col" className="px-4 py-3">Action</th>
              <th scope="col" className="px-4 py-3">Target user</th>
              <th scope="col" className="px-4 py-3">Reason</th>
              <th scope="col" className="px-4 py-3">IP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.entries.map((e) => (
              <tr key={e.id}>
                <td className="whitespace-nowrap px-4 py-3">{formatDate(e.at)}</td>
                <td className="px-4 py-3">{e.actor === "cli" ? "CLI (set-admin)" : e.actor === "self" ? "The user (self-service)" : e.admin?.email || "—"}</td>
                <td className="px-4 py-3">
                  {AUDIT_ACTION_LABELS[e.action] || e.action}
                  {e.revoke && (
                    <span className="block text-xs text-slate-500">
                      Shopify: {e.revoke.shopify || "—"} · eBay: {e.revoke.ebay || "—"} · Amazon: {e.revoke.amazon || "—"}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <Link href={`/admin/users/${e.targetUserId}`} className="font-mono text-xs text-indigo-700 hover:underline">{e.targetUserId}</Link>
                </td>
                <td className="max-w-xs px-4 py-3 break-words">{e.reason || "—"}</td>
                <td className="whitespace-nowrap px-4 py-3 font-mono text-xs">{e.ip || "—"}</td>
              </tr>
            ))}
            {!data.entries.length && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-slate-500">No entries yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination basePath="/admin/audit" page={data.page} limit={data.limit} total={data.total} />
    </div>
  );
}
