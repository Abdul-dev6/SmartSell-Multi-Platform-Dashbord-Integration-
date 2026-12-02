"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CircleCheck, TriangleAlert, X, FlaskConical } from "lucide-react";

// Small shared pieces for the Daraz pages.

export const rupees = (value) =>
  value === null || value === undefined || Number.isNaN(Number(value))
    ? "—"
    : `Rs ${Number(value).toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;

export const LOW_STOCK = 5;

// JSON request helper: returns { ok, status, data }.
export async function api(url, { method = "GET", body } = {}) {
  try {
    const response = await fetch(url, {
      method,
      cache: "no-store",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  } catch {
    return { ok: false, status: 0, data: { message: "Could not reach the server. Check your connection." } };
  }
}

// Toasts: const { toast, Toasts } = useToasts(); toast("error", "…")
export function useToasts() {
  const [items, setItems] = useState([]);
  const seq = useRef(0);
  const dismiss = useCallback((id) => setItems((list) => list.filter((t) => t.id !== id)), []);
  const toast = useCallback(
    (type, text) => {
      seq.current += 1;
      const id = seq.current;
      setItems((list) => [...list.slice(-3), { id, type, text }]);
      setTimeout(() => dismiss(id), type === "error" ? 8000 : 4000);
    },
    [dismiss],
  );
  function Toasts() {
    return (
      <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2">
        {items.map((t) => (
          <div
            key={t.id}
            role={t.type === "error" ? "alert" : "status"}
            className={`pointer-events-auto flex items-start gap-2 rounded-xl px-4 py-3 text-sm shadow-lg ${t.type === "error" ? "bg-red-600 text-white" : "bg-slate-900 text-white"}`}
          >
            {t.type === "error" ? <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
            <span className="flex-1">{t.text}</span>
            <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss" className="opacity-70 hover:opacity-100">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    );
  }
  return { toast, Toasts };
}

export function SkeletonRows({ rows = 5, cols = 6 }) {
  return Array.from({ length: rows }, (_, r) => (
    <tr key={r} aria-hidden="true">
      {Array.from({ length: cols }, (_, c) => (
        <td key={c} className="px-4 py-3">
          <div className="h-4 animate-pulse rounded bg-slate-200" />
        </td>
      ))}
    </tr>
  ));
}

export function NotConnected() {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
      <p className="text-lg font-semibold text-slate-900">Daraz is not connected</p>
      <p className="mt-1 text-sm text-slate-500">Connect your Daraz shop to manage its products and orders here.</p>
      <Link href="/dashboard/ecommerce/integration" className="mt-4 inline-block rounded-xl bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600">
        Go to Integrations
      </Link>
    </div>
  );
}

export function MockBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
      <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" /> Mock data
    </span>
  );
}

const STATUS_TONE = {
  active: "bg-emerald-50 text-emerald-800",
  inactive: "bg-slate-100 text-slate-600",
  pending: "bg-amber-50 text-amber-800",
  packed: "bg-sky-50 text-sky-800",
  ready_to_ship: "bg-indigo-50 text-indigo-800",
  shipped: "bg-blue-50 text-blue-800",
  delivered: "bg-emerald-50 text-emerald-800",
  canceled: "bg-red-50 text-red-700",
  returned: "bg-orange-50 text-orange-800",
  failed: "bg-red-50 text-red-700",
};

export function StatusBadge({ status }) {
  const label = String(status || "unknown").replaceAll("_", " ");
  return <span className={`inline-block whitespace-nowrap rounded-lg px-2 py-0.5 text-xs font-medium capitalize ${STATUS_TONE[status] || "bg-slate-100 text-slate-600"}`}>{label}</span>;
}

// Debounced value (search boxes).
export function useDebounced(value, ms = 350) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}
