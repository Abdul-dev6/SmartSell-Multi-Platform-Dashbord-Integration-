import Link from "next/link";

// Server-rendered previous/next links that keep the other query values.
export default function Pagination({ basePath, page, limit, total, query = {} }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  const href = (p) => {
    const params = new URLSearchParams({ ...Object.fromEntries(Object.entries(query).filter(([, v]) => v)), page: String(p) });
    return `${basePath}?${params}`;
  };
  return (
    <nav aria-label="Pagination" className="mt-4 flex items-center justify-between text-sm text-slate-600">
      <span>
        Page {Math.min(page, pages)} of {pages} · {total} total
      </span>
      <span className="flex gap-2">
        {page > 1 ? (
          <Link href={href(page - 1)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 hover:bg-slate-50">
            Previous
          </Link>
        ) : null}
        {page < pages ? (
          <Link href={href(page + 1)} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 hover:bg-slate-50">
            Next
          </Link>
        ) : null}
      </span>
    </nav>
  );
}
