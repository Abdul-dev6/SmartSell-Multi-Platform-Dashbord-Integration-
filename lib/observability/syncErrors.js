import SyncError, { SYNC_ERROR_RETENTION_MS } from "@/models/SyncError";
import { logWarn } from "@/lib/observability/log";

const NETWORK_CODES = new Set(["ECONNABORTED", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]);
const AUTH_CODES = /^(reconnect_required|invalid_grant|unauthorized|unauthorized_client|invalid_token|token_expired|reauth_required|Unauthorized)$/i;
const RATE_CODES = /^(QuotaExceeded|rate_limited|TooManyRequests)$/i;
const PERMISSION_CODES = /^(AccessDenied|forbidden|permission_denied|insufficient_scope)$/i;
const VALIDATION_CODES = /^(InvalidInput|validation|ValidationError|InvalidRequest|bad_request)$/i;

// Maps any failure to one of SYNC_ERROR_TYPES. Reads only the HTTP status
// and error code, never the message, so no marketplace text is kept.
export function classifySyncError(error) {
  const status = error?.response?.status ?? error?.status ?? error?.httpStatus;
  if (status === 401) return "auth_expired";
  if (status === 403) return "permission_denied";
  if (status === 429) return "rate_limited";
  if (status === 400 || status === 404 || status === 409 || status === 422) return "validation";
  if (typeof status === "number" && status >= 500) return "network";

  const code = typeof error === "string" ? error : String(error?.code || error?.name || "");
  if (NETWORK_CODES.has(code) || /timeout|network|fetch failed/i.test(code)) return "network";
  if (AUTH_CODES.test(code)) return "auth_expired";
  if (RATE_CODES.test(code)) return "rate_limited";
  if (PERMISSION_CODES.test(code)) return "permission_denied";
  if (VALIDATION_CODES.test(code)) return "validation";
  return "unknown";
}

// Never throws: recording the failure must not break the sync's own error
// handling.
export async function recordSyncError({ marketplace, kind = "sync", outcome = "failed", user, connection, error, errorType }) {
  if (!user) return;
  const now = new Date();
  try {
    await SyncError.create({
      marketplace,
      kind,
      outcome,
      user,
      connection: connection || undefined,
      errorType: errorType || classifySyncError(error),
      occurredAt: now,
      expiresAt: new Date(now.getTime() + SYNC_ERROR_RETENTION_MS),
    });
  } catch (recordError) {
    logWarn(null, "sync_error_record_failed", recordError, { message: false, marketplace, kind });
  }
}
