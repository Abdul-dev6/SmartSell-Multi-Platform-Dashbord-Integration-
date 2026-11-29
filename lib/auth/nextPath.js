// Where to send the user after signing in. Only pages the role may open are
// allowed, so a crafted ?next= can't redirect to another site ("//evil.com",
// "https://…"), to an unrelated page, or (for a seller) to the Admin Console.
export const SELLER_HOME = "/dashboard";
export const ADMIN_HOME = "/admin";
// Kept for callers that don't know the role yet (it is the seller home).
export const DEFAULT_AFTER_LOGIN = SELLER_HOME;

const SECTIONS = {
  seller: ["dashboard"],
  admin: ["admin", "dashboard"],
};

export function homeFor(role) {
  return role === "admin" ? ADMIN_HOME : SELLER_HOME;
}

export function safeNextPath(next, role = "seller") {
  const home = homeFor(role);
  if (typeof next !== "string") return home;
  const sections = SECTIONS[role === "admin" ? "admin" : "seller"].join("|");
  const re = new RegExp(`^/(${sections})(/[A-Za-z0-9_\\-/[\\].]*)?(\\?[^#\\s]*)?$`);
  if (!re.test(next)) return home;
  if (next.includes("//") || next.includes("\\")) return home;
  return next;
}
