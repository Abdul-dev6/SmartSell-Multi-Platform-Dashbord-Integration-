import crypto from "node:crypto";

// The OAuth `state` cookie set by /api/daraz/connect and checked (then
// deleted) by /api/daraz/callback. Value: "<random state>.<user id>".
export const DARAZ_STATE_COOKIE = "daraz_oauth_state";
export const DARAZ_STATE_COOKIE_PATH = "/api/daraz/callback";

// True when the state Daraz returned matches the cookie and the cookie was
// issued to this same user. Compared in constant time.
export function stateMatches(cookieValue, returnedState, userId) {
  const [savedState, savedUser] = String(cookieValue || "").split(".");
  if (!savedState || !returnedState || savedUser !== String(userId)) return false;
  const a = Buffer.from(savedState);
  const b = Buffer.from(String(returnedState));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
