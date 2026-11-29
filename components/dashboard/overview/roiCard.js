// What the ROI card shows for a period's `roi` (lib/analytics/dashboard.js):
// the value, a coverage note, and an optional link to add product costs.
// The Products page, filtered to variants without a Cost per item.
export const ADD_COSTS_HREF = "/dashboard/ecommerce/product?cost=missing";

export const ROI_INFO =
  "ROI uses item prices and Shopify fees, excluding tax, shipping and order discounts, so its revenue differs from the Revenue card.";

const unitsText = (n) => `${n.toLocaleString()} unit${n === 1 ? "" : "s"}`;

export function roiCardContent(roi) {
  const costed = roi?.costedUnits ?? 0;
  const total = roi?.totalUnits ?? 0;
  switch (roi?.status) {
    case "complete":
      return { value: `${roi.value}%`, note: `Based on all ${unitsText(total)} sold`, action: null };
    case "partial":
      return {
        value: `${roi.value}%`,
        note: `Based on ${costed.toLocaleString()} of ${unitsText(total)} sold`,
        action: { label: "Add missing costs", href: ADD_COSTS_HREF, style: "link" },
      };
    case "insufficient_costs":
      return {
        value: "—",
        note: `Only ${costed.toLocaleString()} of ${unitsText(total)} sold ${total === 1 ? "has" : "have"} a cost`,
        action: { label: "Add product costs", href: ADD_COSTS_HREF, style: "button" },
      };
    case "zero_cost":
      return {
        value: "—",
        note: "The products sold have a cost of 0",
        action: { label: "Add product costs", href: ADD_COSTS_HREF, style: "button" },
      };
    default:
      return { value: "—", note: "No units sold in this period", action: null };
  }
}
