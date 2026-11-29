import Link from "next/link";
import { guardAdminPage } from "@/components/admin/guard";
import Pagination from "@/components/admin/Pagination";
import { formatDate, MARKETPLACE_LABELS } from "@/components/admin/format";
import { listUsers } from "@/lib/admin/users";
import { AdminInputError, parsePaging, parseSearch } from "@/lib/admin/validate";

export const dynamic = "force-dynamic";

const first = (v) => (Array.isArray(v) ? v[0] : v);

export default async function AdminUsersPage({ searchParams }) {
  const { denied } = await guardAdminPage("/admin/users");
  if (denied) return denied;

  const sp = await searchParams;
  let q = "";
  let paging = { page: 1, limit: 25 };
  let inputError = null;
  try {
    q = parseSearch(first(sp.q));
    paging = parsePaging({ page: first(sp.page), limit: first(sp.limit) });
  } catch (error) {
    if (!(error instanceof AdminInputError)) throw error;
    inputError = error.message;
  }
  const data = await listUsers({ q, ...paging });

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold text-slate-900">Users</h1>
      {first(sp.deleted) === "1" && (
        <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          The account was permanently deleted.
        </p>
      )}

      <form method="get" action="/admin/users" className="flex flex-wrap gap-2" role="search">
        <label htmlFor="q" className="sr-only">Search by name or email</label>
        <input
          id="q"
          name="q"
          defaultValue={q}
          maxLength={100}
          placeholder="Search by name or email"
          className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
        />
        <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
          Search
        </button>
      </form>
      {inputError && <p role="alert" className="text-sm text-red-700">{inputError}</p>}

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th scope="col" className="px-4 py-3">Name</th>
              <th scope="col" className="px-4 py-3">Email</th>
              <th scope="col" className="px-4 py-3">Signed up</th>
              <th scope="col" className="px-4 py-3">Last login</th>
              <th scope="col" className="px-4 py-3">Role</th>
              <th scope="col" className="px-4 py-3">Status</th>
              <th scope="col" className="px-4 py-3">Marketplaces</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.users.map((u) => (
              <tr key={u.id} className="hover:bg-slate-50">
                <td className="px-4 py-3">
                  <Link href={`/admin/users/${u.id}`} className="font-medium text-indigo-700 hover:underline">
                    {u.name || "(no name)"}
                  </Link>
                </td>
                <td className="px-4 py-3">{u.email}</td>
                <td className="whitespace-nowrap px-4 py-3">{formatDate(u.signupAt, { time: false })}</td>
                <td className="whitespace-nowrap px-4 py-3">{formatDate(u.lastLoginAt)}</td>
                <td className="px-4 py-3 capitalize">{u.role}</td>
                <td className="px-4 py-3">
                  <span className={u.status === "active" ? "text-emerald-700" : "font-medium text-red-700"}>
                    {u.status === "suspended" ? "Suspended" : u.status === "deleting" ? "Being deleted" : "Active"}
                  </span>
                </td>
                <td className="px-4 py-3">{u.marketplaces.map((m) => MARKETPLACE_LABELS[m] || m).join(", ") || "—"}</td>
              </tr>
            ))}
            {!data.users.length && (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-slate-500">No users found.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination basePath="/admin/users" page={data.page} limit={data.limit} total={data.total} query={{ q }} />
    </div>
  );
}
