import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireAdminPage } from "@/lib/auth/requireAdmin";
import { getClientIp } from "@/lib/rateLimit";

export function Forbidden() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center gap-4 px-4 text-center">
      <p className="text-sm font-semibold tracking-wide text-slate-500">403</p>
      <h1 className="text-2xl font-semibold text-slate-900">You don&apos;t have access to this page</h1>
      <p className="text-slate-600">The Admin Console is only available to SmartSell administrators.</p>
      <Link href="/dashboard" className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800">
        Go to Seller Dashboard
      </Link>
    </main>
  );
}

// Every /admin page starts with this. No session → Login (remembering the
// page); signed in but not an admin → the 403 page. The role is read from
// the database on each request.
export async function guardAdminPage(path) {
  const result = await requireAdminPage();
  if (result.status === 401) redirect(`/Login?next=${encodeURIComponent(path)}`);
  if (result.status !== 200) return { admin: null, denied: <Forbidden /> };
  return { admin: result.admin, denied: null };
}

export async function requestIp() {
  return getClientIp({ headers: await headers() });
}
