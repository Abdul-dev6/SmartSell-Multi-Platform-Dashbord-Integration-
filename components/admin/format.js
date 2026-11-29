// Dates in the Admin Console are shown in UTC so every admin reads the same time.
export function formatDate(value, { time = true } = {}) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const iso = date.toISOString();
  return time ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : iso.slice(0, 10);
}

export const MARKETPLACE_LABELS = { shopify: "Shopify", ebay: "eBay", amazon: "Amazon" };

export const ERROR_TYPE_LABELS = {
  auth_expired: "Authorization expired",
  rate_limited: "Rate limited",
  permission_denied: "Permission denied",
  network: "Network / marketplace unavailable",
  validation: "Rejected request",
  unknown: "Unknown",
};

export const AUDIT_ACTION_LABELS = {
  "user.view": "Viewed user",
  "user.suspend": "Suspended user",
  "user.unsuspend": "Unsuspended user",
  "user.delete": "Deleted user",
  "role.grant": "Granted admin",
  "role.revoke": "Removed admin",
};
