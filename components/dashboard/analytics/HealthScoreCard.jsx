"use client";

import useApiData from "@/components/dashboard/shared/useApiData";

const GRADE = {
  good: ["Good", "text-emerald-700"],
  fair: ["Fair", "text-amber-700"],
  needs_attention: ["Needs attention", "text-red-700"],
};

// Business health score (0–100) and its four parts, with a tip for weak ones.
export default function HealthScoreCard() {
  const { body, error } = useApiData("/api/analytics/health");
  const h = body?.data;
  if (error || !h) return null;
  const [gradeLabel, gradeText] = GRADE[h.grade] || ["Not enough data", "text-slate-500"];

  return (
    <section aria-labelledby="health-heading" className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="health-heading" className="text-base font-semibold text-slate-900">Business health</h2>
        <p className="text-sm">
          <span className="text-2xl font-semibold tabular-nums text-slate-900">{h.score ?? "—"}</span>
          <span className="text-slate-400"> / 100</span>
          <span className={`ml-2 font-medium ${gradeText}`}>{gradeLabel}</span>
        </p>
      </div>
      <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {h.parts.map((p) => (
          <li key={p.key} className="rounded-xl bg-slate-50 p-3">
            <div className="flex items-baseline justify-between text-sm">
              <span className="font-medium text-slate-700">{p.label}</span>
              <span className="tabular-nums text-slate-900">{p.score ?? "—"}</span>
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-slate-200" aria-hidden="true">
              <div
                className={`h-1.5 rounded-full ${p.score === null ? "" : p.score >= 80 ? "bg-emerald-500" : p.score >= 60 ? "bg-amber-500" : "bg-red-500"}`}
                style={{ width: `${p.score ?? 0}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-slate-500">{p.detail}</p>
            {p.tip && <p className="mt-1 text-xs font-medium text-red-700">{p.tip}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
