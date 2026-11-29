import mongoose from "mongoose";

export const MAX_SEARCH_LENGTH = 100;
export const MIN_REASON_LENGTH = 3;
export const MAX_REASON_LENGTH = 500;

export class AdminInputError extends Error {
  constructor(message, field) {
    super(message);
    this.name = "AdminInputError";
    this.field = field;
  }
}

export function parseObjectId(value, field = "id") {
  if (typeof value !== "string" || !mongoose.isValidObjectId(value) || !/^[0-9a-f]{24}$/i.test(value)) {
    throw new AdminInputError("Invalid id.", field);
  }
  return new mongoose.Types.ObjectId(value);
}

// Positive integer within [min, max]; missing means the default.
export function parseInteger(value, { field, min, max, fallback }) {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value !== "string" && typeof value !== "number") throw new AdminInputError(`Invalid ${field}.`, field);
  const text = String(value);
  if (!/^\d{1,6}$/.test(text)) throw new AdminInputError(`Invalid ${field}.`, field);
  const n = Number(text);
  if (n < min || n > max) throw new AdminInputError(`${field} must be between ${min} and ${max}.`, field);
  return n;
}

export function parsePaging(params, { maxLimit = 100, defaultLimit = 25 } = {}) {
  const page = parseInteger(params.get?.("page") ?? params.page, { field: "page", min: 1, max: 10000, fallback: 1 });
  const limit = parseInteger(params.get?.("limit") ?? params.limit, { field: "limit", min: 1, max: maxLimit, fallback: defaultLimit });
  return { page, limit };
}

export function parseSearch(value) {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") throw new AdminInputError("Invalid search.", "q");
  const q = value.trim();
  if (q.length > MAX_SEARCH_LENGTH) throw new AdminInputError(`Search must be at most ${MAX_SEARCH_LENGTH} characters.`, "q");
  return q;
}

export function parseReason(value) {
  if (typeof value !== "string") throw new AdminInputError("A reason is required.", "reason");
  const reason = value.trim().replace(/\s+/g, " ");
  if (reason.length < MIN_REASON_LENGTH || reason.length > MAX_REASON_LENGTH) {
    throw new AdminInputError(`Reason must be ${MIN_REASON_LENGTH}–${MAX_REASON_LENGTH} characters.`, "reason");
  }
  return reason;
}

// Audit entries must not hold a user's email or name, and the reason is
// stored in the audit log, so a reason that contains either is refused.
// Names shorter than 3 characters are not checked (they would match
// ordinary words).
export function assertReasonOmitsIdentity(reason, { email, name } = {}) {
  const text = reason.toLowerCase();
  const normalizedName = typeof name === "string" ? name.trim().replace(/\s+/g, " ").toLowerCase() : "";
  const leaks =
    (typeof email === "string" && email && text.includes(email.toLowerCase())) ||
    (normalizedName.length >= 3 && text.includes(normalizedName));
  if (leaks) {
    throw new AdminInputError("The reason can't include the user's email address or name. Describe the reason without them.", "reason");
  }
}

export function parseConfirmEmail(value) {
  if (typeof value !== "string" || !value.trim()) throw new AdminInputError("Type the user's email address to confirm.", "email");
  const email = value.trim().toLowerCase();
  if (email.length > 254) throw new AdminInputError("Type the user's email address to confirm.", "email");
  return email;
}

export const escapeRegex =(text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
