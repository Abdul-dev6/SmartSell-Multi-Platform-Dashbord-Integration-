"use client";

import Link from "next/link";
import ProductThumb from "@/components/dashboard/shared/ProductThumb";
import { formatMoney } from "@/components/dashboard/shared/format";
import { deleteProductWithConfirm, shopifyAdminUrl } from "@/components/dashboard/products/deleteProduct";
import { deleteEbayProductWithConfirm } from "@/components/dashboard/products/deleteEbayProduct";
import { useState } from "react";
import { motion } from "framer-motion";
import { ExternalLink, Pencil, Trash2 } from "lucide-react";
import { ListProgress, useIncrementalList } from "@/components/dashboard/shared/useIncrementalList";

// Shared by the Products, Listing and Inventory pages. `showLocation` adds
// the stock location, the exact quantity and the last update (Inventory).
// Optional selection for bulk actions (off unless `selectable`): Shopify
// products only, selected by product (all of a product's rows together).
export const isBulkSelectable = (item) => (item.marketplace || "shopify") === "shopify" && Boolean(item.local_id) && !item.sample;

export default function ProductTable({ ProductData = [], onChanged, showLocation = false, selectable = false, selectedIds = null, onToggleSelect, onToggleAll }) {
  const [deletingId, setDeletingId] = useState(null);
  const [error, setError] = useState(null);
  const { visible, setRoot, setSentinel, shown, total, hasMore } = useIncrementalList(ProductData);

  // Shopify product statuses.
  const badgeColor = (status) => {
    switch (status) {
      case "active":
        return "bg-green-100 text-green-700";

      case "draft":
        return "bg-yellow-100 text-yellow-700";

      default:
        return "bg-slate-100 text-slate-600";
    }
  };

  const handleDelete = async (item) => {
    setDeletingId(item.local_id);
    setError(null);
    const remove = item.marketplace === "ebay" ? deleteEbayProductWithConfirm : deleteProductWithConfirm;
    const result = await remove({ id: item.local_id, title: item.title });
    setDeletingId(null);
    if (result.error) setError(`${item.title}: ${result.error}`);
    if (result.deleted) await onChanged?.();
  };

  function StockavailabilityStatus(available) {
    // null means Shopify does not track quantity for this item.
    if (available === null || available === undefined) {
      return "Not tracked";
    }
    if (available <= 0) {
      return "Out of Stock";
    } else if (available > 0 && available <= 10) {
      return "Low Stock";
    } else {
      return "In Stock";
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="mt-8 rounded-2xl bg-white shadow-lg border border-slate-200 overflow-hidden"
    >
      {error && (
        <p role="alert" className="border-b border-red-200 bg-red-50 px-6 py-3 text-sm text-red-800">
          {error}
        </p>
      )}
      <div ref={setRoot} className="max-h-[30rem] overflow-auto">
      <table className="w-full min-w-[920px]">
        <thead className="sticky top-0 z-10 bg-slate-100">
          <tr>
            {selectable && (
              <th className="w-10 pl-4 text-left">
                <input
                  type="checkbox"
                  aria-label="Select all Shopify products shown"
                  className="h-4 w-4 accent-indigo-600"
                  checked={(() => {
                    const ids = [...new Set(visible.filter(isBulkSelectable).map((i) => i.local_id))];
                    return ids.length > 0 && ids.every((id) => selectedIds?.has(id));
                  })()}
                  onChange={(e) => onToggleAll?.([...new Set(visible.filter(isBulkSelectable).map((i) => i.local_id))], e.target.checked)}
                />
              </th>
            )}
            <th className="px-6 py-4 text-left">Product</th>

            <th className="text-left">SKU</th>

            <th className="text-left">Marketplace</th>

            <th className="text-left">Price</th>

            {showLocation && <th className="text-left">Location</th>}

            <th className="text-left">Stock</th>

            <th className="text-left">Status</th>

            {showLocation && <th className="text-left">Updated</th>}

            <th className="text-center">Actions</th>
          </tr>
        </thead>

        <tbody>
          {visible.map((item) => (
            <motion.tr
              key={item.row_id ?? item.id}
              whileHover={{
                backgroundColor: "#F8FAFC",
              }}
              className="border-b"
            >
              {selectable && (
                <td className="w-10 pl-4">
                  {isBulkSelectable(item) && (
                    <input
                      type="checkbox"
                      aria-label={`Select ${item.title}`}
                      className="h-4 w-4 accent-indigo-600"
                      checked={Boolean(selectedIds?.has(item.local_id))}
                      onChange={() => onToggleSelect?.(item.local_id)}
                    />
                  )}
                </td>
              )}
              <td className="px-6 py-5">
                <div className="flex items-center gap-4">
                  <ProductThumb src={item.image} alt={item.title} />

                  <div>
                    <h2 className="font-semibold">{item.title}</h2>
                    {item.sample && (
                      <span
                        className="mt-1 inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wide text-amber-700 ring-1 ring-inset ring-amber-200"
                        title="Amazon SP-API Sandbox sample data, not a real listing"
                      >
                        Sandbox sample{item.asin ? ` · ASIN ${item.asin}` : ""}
                      </span>
                    )}
                    {item.variant_count > 1 && (
                      <p className="text-xs text-slate-500">{item.variant_title}</p>
                    )}
                  </div>
                </div>
              </td>

              <td>{item.sku}</td>

              <td>
                <span
                  className={`rounded-full px-3 py-1 text-sm ${
                    item.marketplace === "ebay"
                      ? "bg-amber-100 text-amber-700"
                      : item.marketplace === "amazon"
                        ? "bg-orange-100 text-orange-700"
                        : "bg-indigo-100 text-indigo-600"
                  }`}
                >
                  {item.platform}
                </span>
              </td>

              <td>{formatMoney(item.price, item.currency)}</td>

              {showLocation && <td>{item.location_name || item.location_id || "—"}</td>}

              <td>
                {showLocation && typeof item.available === "number" && (
                  <span className="mr-2 font-semibold">{item.available}</span>
                )}
                <span className={showLocation ? "text-sm text-slate-500" : ""}>{item.sample ? "—" : StockavailabilityStatus(item.available)}</span>
              </td>

              <td>
                <span
                  className={`rounded-full px-3 py-1 text-sm ${badgeColor(
                    item.status,
                  )}`}
                >
                  {item.status}
                </span>
              </td>

              {showLocation && (
                <td className="text-sm text-slate-500">
                  {item.updated_at ? new Date(item.updated_at).toLocaleDateString() : "—"}
                </td>
              )}

              <td>
                <div className="flex justify-center gap-3">
                  {item.marketplace === "ebay" && item.listing_url && (
                    <a
                      href={item.listing_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg bg-blue-100 p-2 hover:bg-blue-200"
                      aria-label={`View ${item.title} on eBay`}
                      title="View on eBay"
                    >
                      <ExternalLink size={18} aria-hidden="true" />
                    </a>
                  )}

                  {(item.marketplace || "shopify") === "shopify" && item.shop && item.product_id && (
                    <a
                      href={shopifyAdminUrl.product(item.shop, item.product_id)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg bg-blue-100 p-2 hover:bg-blue-200"
                      aria-label={`View ${item.title} in Shopify admin`}
                      title="View in Shopify admin"
                    >
                      <ExternalLink size={18} aria-hidden="true" />
                    </a>
                  )}

                  {item.sample && <span className="text-xs text-slate-400">Read-only sample</span>}

                  {item.local_id && (
                    <Link
                      href={
                        item.marketplace === "ebay"
                          ? `/dashboard/ecommerce/product/ebay/${item.local_id}/edit`
                          : `/dashboard/ecommerce/product/${item.local_id}/edit`
                      }
                      className="rounded-lg bg-yellow-100 p-2 hover:bg-yellow-200"
                      aria-label={`Edit ${item.title}`}
                      title="Edit"
                    >
                      <Pencil size={18} aria-hidden="true" />
                    </Link>
                  )}

                  {item.local_id && (
                    <button
                      type="button"
                      onClick={() => handleDelete(item)}
                      disabled={deletingId === item.local_id}
                      className="rounded-lg bg-red-100 p-2 hover:bg-red-200 disabled:opacity-50"
                      aria-label={`Delete ${item.title} from ${item.platform || "Shopify"}`}
                      title={`Delete from ${item.platform || "Shopify"}`}
                    >
                      <Trash2 size={18} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </td>
            </motion.tr>
          ))}
        </tbody>
      </table>
      <div ref={setSentinel} aria-hidden="true" className="h-px" />
      </div>
      <ListProgress shown={shown} total={total} hasMore={hasMore} />
    </motion.div>
  );
}
