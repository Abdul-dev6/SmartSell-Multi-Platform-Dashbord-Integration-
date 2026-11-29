import Link from "next/link";
import { requireAdminPage } from "@/lib/auth/requireAdmin";

export const metadata = {
  title: "Admin Console · SmartSell",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

const NAV = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/users", label: "Users" },
  { href: "/admin/health", label: "System health" },
  { href: "/admin/audit", label: "Audit log" },
];

// The navigation is shown only to admins. Access itself is enforced by each
// page (components/admin/guard.jsx), not by this layout.
export default async function AdminLayout({ children }) {
  const { status } = await requireAdminPage();
  if (status !== 200) return <div className="min-h-screen bg-slate-50">{children}</div>;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="font-bold text-slate-900">SmartSell</span>
            <span className="rounded-md bg-slate-900 px-2 py-0.5 text-xs font-semibold text-white">Admin Console</span>
          </div>
          <Link
            href="/dashboard"
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Switch to Seller Dashboard
          </Link>
        </div>
        <nav aria-label="Admin" className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 pb-2">
          {NAV.map(({ href, label }) => (
            <Link key={href} href={href} className="whitespace-nowrap rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100 hover:text-slate-900">
              {label}
            </Link>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
