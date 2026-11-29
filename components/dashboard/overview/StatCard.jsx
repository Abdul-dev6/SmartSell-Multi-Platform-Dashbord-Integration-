"use client";

// `value` is pre-formatted by the caller. `percentage` is a real
// period-over-period change, or null when there is no baseline. `unit` is
// what the change is measured in ("%" by default; " pts" for a change in
// percentage points, e.g. ROI).
// `footer` (optional) is rendered under the change badge. `info` (optional)
// adds an ⓘ next to the title that shows the text on hover or keyboard focus.
const CardDashboard = ({ title, value, percentage, month, icon, goodWhenUp = true, unit = "%", footer = null, info = null }) => {
  const Icon = icon; // Assign the icon component to a capitalized variable
  const hasChange = typeof percentage === "number";
  const isGood = hasChange && (percentage >= 0) === goodWhenUp;
  const tone = !hasChange
    ? "bg-slate-100 text-slate-500"
    : isGood
      ? "bg-green-300/10 text-green-600"
      : "bg-red-300/10 text-red-600";

  return (
    <>
      <div className="flex min-w-0 flex-col pt-2">
        <div className="flex items-center gap-1.5">
          <h1 className="text-sm sm:text-base font-medium text-slate-500 dark:text-slate-700">{title}</h1>
          {info && (
            <span className="group relative inline-flex">
              <button
                type="button"
                aria-label={`About ${title}: ${info}`}
                className="flex h-4 w-4 items-center justify-center rounded-full text-xs leading-none text-slate-400 hover:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                ⓘ
              </button>
              <span
                role="tooltip"
                className="pointer-events-none invisible absolute left-1/2 top-full z-20 mt-2 w-64 -translate-x-1/2 rounded-lg bg-slate-900 px-3 py-2 text-xs font-normal text-white opacity-0 shadow-lg transition-opacity group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100"
              >
                {info}
              </span>
            </span>
          )}
        </div>
        <p className="pb-2 text-2xl font-semibold text-slate-900 dark:text-slate-800">{value}</p>
        <div className="flex items-center gap-2 text-[60%] sm:text-xs">
          <span className={`rounded-lg p-1 font-medium ${tone}`}>
            {hasChange ? `${percentage > 0 ? "+" : ""}${percentage}${unit}` : "—"}
          </span>
          <span className="text-slate-400 truncate">{month}</span>
        </div>
        {footer && <div className="mt-2 text-xs text-slate-500">{footer}</div>}
      </div>
      <div className="flex py-4 px-4 bg-gradient-to-br from-indigo-500 to-sky-500 rounded-2xl shadow-lg shadow-indigo-500/20">
        <Icon className="text-2xl text-white" aria-hidden="true" />
      </div>
    </>
  );
};

export default CardDashboard;
