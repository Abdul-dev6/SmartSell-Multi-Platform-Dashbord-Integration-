"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { api } from "@/components/dashboard/daraz/ui";

const field = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm";
const emptyVariant = () => ({ sellerSku: "", color: "", size: "", price: "", quantity: "" });

function initial(product) {
  if (!product) {
    return { name: "", category: "", brand: "No Brand", description: "", images: "", variants: [emptyVariant()], weight: "", length: "", width: "", height: "" };
  }
  return {
    name: product.name || "",
    category: product.category || "",
    brand: product.brand || "",
    description: product.description || "",
    images: (product.images || []).join("\n"),
    variants: product.skus.map((s) => ({ sellerSku: s.sellerSku, skuId: s.skuId || undefined, color: s.color || "", size: s.size || "", price: String(s.price ?? ""), quantity: String(s.quantity ?? "") })),
    weight: "",
    length: "",
    width: "",
    height: "",
  };
}

// Add / edit a Daraz product in a dialog. `product` null = add.
export default function ProductForm({ product, onClose, onSaved }) {
  const dialogRef = useRef(null);
  const [form, setForm] = useState(() => initial(product));
  const [errors, setErrors] = useState([]);
  const [busy, setBusy] = useState(false);
  const editing = Boolean(product);

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const setVariant = (i, key) => (e) => setForm((f) => ({ ...f, variants: f.variants.map((v, j) => (j === i ? { ...v, [key]: e.target.value } : v)) }));

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setErrors([]);
    const pkg = Object.fromEntries(["weight", "length", "width", "height"].filter((k) => form[k] !== "").map((k) => [k, Number(form[k])]));
    const body = {
      name: form.name,
      category: form.category,
      brand: form.brand || "No Brand",
      description: form.description,
      images: form.images.split("\n").map((l) => l.trim()).filter(Boolean),
      skus: form.variants.map((v) => ({
        sellerSku: v.sellerSku,
        ...(v.skuId ? { skuId: v.skuId } : {}),
        ...(v.color ? { color: v.color } : {}),
        ...(v.size ? { size: v.size } : {}),
        price: v.price,
        quantity: v.quantity,
      })),
      ...(Object.keys(pkg).length ? { packageInfo: pkg } : {}),
    };
    const res = editing ? await api(`/api/daraz/products/${product.itemId}`, { method: "PATCH", body }) : await api("/api/daraz/products", { method: "POST", body });
    setBusy(false);
    if (!res.ok) {
      setErrors(res.data.errors?.length ? res.data.errors.map((e) => (e.field ? `${e.field}: ${e.message}` : e.message)) : [res.data.message || "Could not save the product."]);
      return;
    }
    onSaved(res.data.product, editing);
  };

  return (
    <dialog ref={dialogRef} onClose={onClose} aria-labelledby="daraz-form-title" className="w-full max-w-3xl rounded-2xl p-0 backdrop:bg-slate-900/40">
      <form onSubmit={submit} className="flex max-h-[85vh] flex-col">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 id="daraz-form-title" className="text-lg font-semibold text-slate-900">{editing ? "Edit product" : "Add product"}</h2>
          <button type="button" onClick={() => dialogRef.current?.close()} aria-label="Close" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-col gap-4 overflow-y-auto px-6 py-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 sm:col-span-2">
              Name
              <input required minLength={3} maxLength={255} value={form.name} onChange={set("name")} className={field} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
              Category ID
              <input required inputMode="numeric" pattern="\d{1,12}" value={form.category} onChange={set("category")} placeholder="e.g. 10001" className={field} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
              Brand
              <input maxLength={100} value={form.brand} onChange={set("brand")} className={field} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 sm:col-span-2">
              Description
              <textarea rows={3} maxLength={25000} value={form.description} onChange={set("description")} className={field} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-slate-700 sm:col-span-2">
              Image URLs <span className="font-normal text-slate-500">One https URL per line, up to 8. Daraz copies them to its own servers.</span>
              <textarea rows={2} value={form.images} onChange={set("images")} className={field} />
            </label>
          </div>

          <fieldset className="rounded-xl border border-slate-200 p-3">
            <legend className="px-1 text-sm font-semibold text-slate-800">Variants</legend>
            <div className="flex flex-col gap-2">
              {form.variants.map((v, i) => (
                <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1.4fr_1fr_0.8fr_1fr_0.8fr_auto]">
                  <input required aria-label={`Variant ${i + 1} SKU`} placeholder="Seller SKU" value={v.sellerSku} onChange={setVariant(i, "sellerSku")} disabled={editing && Boolean(v.skuId)} className={field} />
                  <input aria-label={`Variant ${i + 1} colour`} placeholder="Colour" value={v.color} onChange={setVariant(i, "color")} className={field} />
                  <input aria-label={`Variant ${i + 1} size`} placeholder="Size" value={v.size} onChange={setVariant(i, "size")} className={field} />
                  <input required aria-label={`Variant ${i + 1} price`} placeholder="Price (Rs)" type="number" min="0" step="0.01" value={v.price} onChange={setVariant(i, "price")} className={field} />
                  <input required aria-label={`Variant ${i + 1} stock`} placeholder="Stock" type="number" min="0" step="1" value={v.quantity} onChange={setVariant(i, "quantity")} className={field} />
                  <button
                    type="button"
                    disabled={form.variants.length === 1}
                    onClick={() => setForm((f) => ({ ...f, variants: f.variants.filter((_, j) => j !== i) }))}
                    aria-label={`Remove variant ${i + 1}`}
                    className="flex items-center justify-center rounded-xl px-2 text-slate-400 hover:bg-red-50 hover:text-red-700 disabled:opacity-30"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
            <button type="button" onClick={() => setForm((f) => ({ ...f, variants: [...f.variants, emptyVariant()] }))} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-orange-700 hover:text-orange-800">
              <Plus className="h-4 w-4" aria-hidden="true" /> Add variant
            </button>
          </fieldset>

          <fieldset className="rounded-xl border border-slate-200 p-3">
            <legend className="px-1 text-sm font-semibold text-slate-800">Package (optional)</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[["weight", "Weight (kg)"], ["length", "Length (cm)"], ["width", "Width (cm)"], ["height", "Height (cm)"]].map(([k, label]) => (
                <input key={k} aria-label={label} placeholder={label} type="number" min="0" step="0.01" value={form[k]} onChange={set(k)} className={field} />
              ))}
            </div>
          </fieldset>

          {errors.length > 0 && (
            <ul role="alert" className="list-disc rounded-xl bg-red-50 py-3 pl-8 pr-4 text-sm text-red-800">
              {errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
          <button type="button" onClick={() => dialogRef.current?.close()} className="rounded-xl px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100">
            Cancel
          </button>
          <button type="submit" disabled={busy} className="rounded-xl bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-50">
            {busy ? "Saving…" : editing ? "Save changes" : "Add product"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
