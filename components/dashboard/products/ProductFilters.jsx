"use client";

import { FilterSelect, MarketplaceSelect, ResultSummary, SearchInput } from "@/components/dashboard/shared/FilterControls";
import { COST_LABELS, DEFAULT_FILTERS, STATUS_LABELS, isFiltered } from "@/components/dashboard/shared/catalogFilters";

export default function ProductFilters({ filters, setFilters, productTypes = [], shown = 0, total = 0 }) {
  const set = (key) => (value) => setFilters((prev) => ({ ...prev, [key]: value }));

  return (
    <div className="mt-8 bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="lg:col-span-2">
          <SearchInput
            value={filters.query}
            onChange={set("query")}
            placeholder="Search name, SKU, vendor..."
            label="Search products"
          />
        </div>

        <MarketplaceSelect value={filters.marketplace} onChange={set("marketplace")} />

        <FilterSelect
          label="Product type"
          value={filters.productType}
          onChange={set("productType")}
          options={productTypes}
          allLabel="All product types"
        />

        <FilterSelect
          label="Status"
          value={filters.status}
          onChange={set("status")}
          options={Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label }))}
          allLabel="All statuses"
        />

        <FilterSelect
          label="Cost"
          value={filters.cost}
          onChange={set("cost")}
          options={Object.entries(COST_LABELS).map(([value, label]) => ({ value, label }))}
          allLabel="Any cost"
        />
      </div>

      <ResultSummary
        shown={shown}
        total={total}
        noun="rows"
        filtered={isFiltered(filters)}
        onReset={() => setFilters(DEFAULT_FILTERS)}
      />
    </div>
  );
}
