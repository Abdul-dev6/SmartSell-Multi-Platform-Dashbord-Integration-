import { NextResponse } from "next/server";
import { clearSessionCookie, SESSION_COOKIE } from "./lib/jwt";
import { homeFor } from "./lib/auth/nextPath";
import { sessionInfo } from "./lib/auth/sessionStatus";
import { isCrossSiteRequest } from "./lib/security/csrf";
import { REQUEST_ID_HEADER } from "./lib/observability/log";

const AUTH_PAGES = ["/Login", "/Signup"];

// The seller's panel moved from /Panel/... to /dashboard/... with lowercase
// segments. Old links (bookmarks, emails, marketplace settings) get a
// permanent redirect; any /Panel page not listed goes to the dashboard home.
const PANEL_REDIRECTS = {
  "/Panel": "/dashboard",
  "/Panel/Dashboard": "/dashboard",
  "/Panel/Analysis/Reports": "/dashboard/analysis/reports",
  "/Panel/Calendar": "/dashboard/calendar",
  "/Panel/User": "/dashboard/user",
  "/Panel/Ecommerce/Integration": "/dashboard/ecommerce/integration",
  "/Panel/Ecommerce/Inventory": "/dashboard/ecommerce/inventory",
  "/Panel/Ecommerce/Listing": "/dashboard/ecommerce/listing",
  "/Panel/Ecommerce/Listing/CreateListing": "/dashboard/ecommerce/listing/create-listing",
  "/Panel/Ecommerce/Product": "/dashboard/ecommerce/product",
  "/Panel/Ecommerce/Amazon": "/dashboard/ecommerce/amazon",
  "/Panel/Ecommerce/AmazonSandbox": "/dashboard/ecommerce/amazon-sandbox",
};
const PANEL_PRODUCT_EDIT = /^\/Panel\/Ecommerce\/Product\/(ebay\/)?([A-Za-z0-9_-]+)\/edit$/;

export function panelRedirectTarget(pathname) {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (PANEL_REDIRECTS[path]) return PANEL_REDIRECTS[path];
  const edit = PANEL_PRODUCT_EDIT.exec(path);
  if (edit) return `/dashboard/ecommerce/product/${edit[1] || ""}${edit[2]}/edit`;
  return "/dashboard";
}

export async function proxy(req) {
  const { pathname, search } = req.nextUrl;

  // Exact case: "/panel" is not an old route. Query strings are kept.
  if (pathname === "/Panel" || pathname.startsWith("/Panel/")) {
    return NextResponse.redirect(new URL(`${panelRedirectTarget(pathname)}${search}`, req.url), 308);
  }

  // The privacy policy moved from /Privacy to /privacy. Old-case links get a
  // permanent redirect; the check is exact-case (next.config redirects match
  // case-insensitively and would loop). The page itself needs no session.
  if (pathname.toLowerCase() === "/privacy") {
    return pathname === "/privacy"
      ? NextResponse.next()
      : NextResponse.redirect(new URL(`/privacy${search}`, req.url), 308);
  }

  // API routes authenticate themselves; here they get a request ID (logged
  // by the route, returned as x-request-id so users can quote it) and the
  // cross-site check for state-changing requests (no session lookup).
  if (pathname.startsWith("/api/")) {
    const requestId = req.headers.get("x-vercel-id") || crypto.randomUUID();
    if (isCrossSiteRequest(req)) {
      const blocked = NextResponse.json(
        { success: false, code: "cross_site_request", message: "Request blocked." },
        { status: 403 },
      );
      blocked.headers.set(REQUEST_ID_HEADER, requestId);
      return blocked;
    }
    const headers = new Headers(req.headers);
    headers.set(REQUEST_ID_HEADER, requestId);
    const response = NextResponse.next({ request: { headers } });
    response.headers.set(REQUEST_ID_HEADER, requestId);
    return response;
  }

  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const { status, role } = await sessionInfo(token);

  // Sign-in pages: skip them only for a real, existing account. A stale
  // cookie (expired, or for a deleted account) is cleared so it can't
  // bounce the visitor away from Login.
  if (AUTH_PAGES.includes(pathname)) {
    if (status === "valid") {
      return NextResponse.redirect(new URL(homeFor(role), req.url));
    }
    const response = NextResponse.next();
    return status === "invalid" ? clearSessionCookie(response) : response;
  }

  // A signed-in seller who opens /admin is let through: the admin pages
  // check the role on the server and render a 403 page.
  if (status === "valid") {
    return NextResponse.next();
  }

  // Send to sign-in, remembering the page that was requested.
  const login = new URL("/Login", req.url);
  login.searchParams.set("next", `${pathname}${search}`);
  const response = NextResponse.redirect(login);
  return status === "invalid" ? clearSessionCookie(response) : response;
}

export const config = {
  matcher: [
    "/Panel",
    "/Panel/:path*",
    "/dashboard",
    "/dashboard/:path*",
    "/admin",
    "/admin/:path*",
    "/Login",
    "/Signup",
    "/api/:path*",
    "/Privacy",
    "/PRIVACY",
  ],
};
