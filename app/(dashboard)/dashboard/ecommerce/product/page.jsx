"use client";

import { motion } from "framer-motion";
import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";

import ProductHeader from "@/components/dashboard/products/ProductHeader";
import ProductCards from "@/components/dashboard/products/ProductCards";
import ProductFilters from "@/components/dashboard/products/ProductFilters";
import ProductTable from "@/components/dashboard/products/ProductTable";
import MarketplaceSync from "@/components/dashboard/shared/MarketplaceSync";
import LoadState from "@/components/dashboard/shared/LoadState";
import useApiData from "@/components/dashboard/shared/useApiData";
import NeedsAttention from "@/components/dashboard/products/NeedsAttention";
import AmazonSandboxProducts from "@/components/dashboard/products/AmazonSandboxProducts";
import useCatalogFilters from "@/components/dashboard/shared/useCatalogFilters";
import { filtersFromParams } from "@/components/dashboard/shared/catalogFilters";
import BulkActionsBar from "@/components/dashboard/products/BulkActionsBar";

export default function ProductsPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <ProductsWithQuery />
    </Suspense>
  );
}

// Remounts when the navbar search or a filter link (?cost=missing) changes,
// so the new values apply.
function ProductsWithQuery() {
  const params = useSearchParams();
  const q = params.get("q") || "";
  const initialFilters = filtersFromParams(params);
  return <ProductsContent key={`${q}|${initialFilters.cost || ""}`} initialQuery={q} initialFilters={initialFilters} />;
}

function ProductsContent({ initialQuery, initialFilters }) {
  // Also asks for Amazon Sandbox sample rows; the server adds them only where
  // the Sandbox viewer is enabled (never in a production build).
  const { body, error, loading, reload } = useApiData("/api/inventory?include=amazonSandbox");
  const ProductData = useMemo(() => body?.data || [], [body]);
  // Sandbox sample rows are listed, but not counted as real products.
  const realProducts = useMemo(() => ProductData.filter((row) => !row.sample), [ProductData]);
  const { filters, setFilters, filtered, options } = useCatalogFilters(ProductData, initialQuery, initialFilters);
  // Bulk actions: selected Shopify products (by SmartSell product id).
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const titles = useMemo(() => new Map(ProductData.map((r) => [r.local_id, r.title])), [ProductData]);
  const toggleSelect = (id) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = (ids, checked) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  return (
    <motion.div
      initial={{
        opacity: 0,
      }}
      animate={{
        opacity: 1,
      }}
      transition={{
        duration: 0.4,
      }}
      className="p-4 sm:p-6 lg:p-8 bg-slate-50 min-h-screen"
    >
      <ProductHeader ProductData={realProducts} />

      <MarketplaceSync body={body} onSynced={reload} autoSyncIfNever />

      <NeedsAttention items={body?.needsAttention} onChanged={reload} />

      <AmazonSandboxProducts sandbox={body?.amazonSandbox} onImported={reload} />

      <LoadState
        loading={loading && !body}
        error={error}
        empty={body?.hasMarketplace && !ProductData.length}
        emptyText="No products synced yet. Use “Sync now” or “Import from eBay” to bring them in."
        onRetry={reload}
      />

      <ProductCards ProductData={realProducts} />

      <ProductFilters
        filters={filters}
        setFilters={setFilters}
        productTypes={options.productTypes}
        shown={filtered.length}
        total={ProductData.length}
      />

      <BulkActionsBar selectedIds={selectedIds} titles={titles} onDone={reload} onClear={() => setSelectedIds(new Set())} />

      <ProductTable
        ProductData={filtered}
        onChanged={reload}
        selectable
        selectedIds={selectedIds}
        onToggleSelect={toggleSelect}
        onToggleAll={toggleAll}
      />
      {ProductData.length > 0 && filtered.length === 0 && (
        <p className="mt-4 text-sm text-slate-500">No products match your filters.</p>
      )}
    </motion.div>
  );
}
