import Link from "next/link";
import { guardAdminPage } from "@/components/admin/guard";
import Pagination from "@/components/admin/Pagination";
import { ERROR_TYPE_LABELS, formatDate, MARKETPLACE_LABELS } from "@/components/admin/format";
import { listRecentErrors } from "@/lib/admin/health";
import { AdminInputError, parsePaging } from "@/lib/admin/validate";

export const dynamic = "force-dynamic";

const first = (v) => (Array.isArray(v) ? v[0] : v);

export default async function AdminHealthPage({ searchParams }) {
  const { denied } = await guardAdminPage("/admin/health");
  if (denied) return denied;

  const sp = await searchParams;
  let paging = { page: 1, limit: 50 };
  try {
    paging = parsePaging({ page: first(sp.page) }, { defaultLimit: 50 });
  } catch (error) {
    if (!(error instanceof AdminInputError)) throw error;
  }
  const data = await listRecentErrors(paging);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">System health</h1>
        <p className="mt-1 text-sm text-slate-600">Recent sync and webhook errors (kept 30 days). No payloads or messages are stored.</p>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th scope="col" className="px-4 py-3">Time</th>
              <th scope="col" className="px-4 py-3">Marketplace</th>
              <th scope="col" className="px-4 py-3">Kind</th>
              <th scope="col" className="px-4 py-3">Error type</th>
              <th scope="col" className="px-4 py-3">User id</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.errors.map((e) => (
              <tr key={e.id}>
                <td className="whitespace-nowrap px-4 py-3">{formatDate(e.at)}</td>
                <td className="px-4 py-3">{MARKETPLACE_LABELS[e.marketplace] || e.marketplace}</td>
                <td className="px-4 py-3">{e.kind}{e.outcome === "partial" ? " (partial)" : ""}</td>
                <td className="px-4 py-3">{ERROR_TYPE_LABELS[e.errorType] || e.errorType}</td>
                <td className="px-4 py-3">
                  <Link href={`/admin/users/${e.userId}`} className="font-mono text-xs text-indigo-700 hover:underline">{e.userId}</Link>
                </td>
              </tr>
            ))}
            {!data.errors.length && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-slate-500">No errors recorded.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination basePath="/admin/health" page={data.page} limit={data.limit} total={data.total} />
    </div>
  );
}
