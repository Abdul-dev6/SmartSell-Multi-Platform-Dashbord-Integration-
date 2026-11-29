import mongoose from "mongoose";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/GetCurrentUser";
import { readJsonBody } from "@/lib/auth/credentials";
import { checkRateLimit } from "@/lib/rateLimit";
import { PRODUCT_WRITE_LIMIT } from "@/lib/products/http";
import { changeProductChannels, deleteProduct, ProductServiceError, updateProduct } from "@/lib/products/service";
import { notify } from "@/lib/notifications";
import { logError } from "@/lib/observability/log";

// Bulk actions on the signed-in seller's Shopify products, one product at a
// time through the same service as single edits (so every product still
// goes through the ownership check, Shopify and the pending-write safety).
//   { ids: [...], action: "status", status: "active" | "draft" | "archived" }
//   { ids: [...], action: "delete", confirm: true }
//   { ids: [...], action: "publish" | "unpublish", publicationIds: ["gid://shopify/Publication/…"] }
//     (sales channels; needs read_publications + write_publications, other
//     channels are left as they are)
// Each product counts against the normal product-write rate limit; once it
// is reached, the rest are reported as "rate_limited" and left unchanged.
export const MAX_BULK = 50;
const STATUSES = { active: "ACTIVE", draft: "DRAFT", archived: "ARCHIVED" };
const LABEL = { active: "set to Active", draft: "set to Draft", archived: "archived", delete: "deleted from Shopify", publish: "published", unpublish: "unpublished" };
const PUBLICATION_ID_RE = /^gid:\/\/shopify\/Publication\/\d{1,20}$/;
const MAX_CHANNELS = 20;

const bad = (message) => NextResponse.json({ success: false, code: "validation", message }, { status: 400 });

export async function POST(req) {
  try {
    const { user, response } = await requireUser(req);
    if (response) return response;

    const body = (await readJsonBody(req)) || {};
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(String))] : null;
    if (!ids || !ids.length) return bad("Select at least one product.");
    if (ids.length > MAX_BULK) return bad(`Select at most ${MAX_BULK} products at a time.`);
    if (ids.some((id) => !mongoose.isValidObjectId(id) || !/^[0-9a-f]{24}$/i.test(id))) return bad("Invalid product id.");
    if (body.action === "status") {
      if (!STATUSES[body.status]) return bad("Status must be active, draft or archived.");
    } else if (body.action === "publish" || body.action === "unpublish") {
      const pubs = Array.isArray(body.publicationIds) ? [...new Set(body.publicationIds)] : [];
      if (!pubs.length || pubs.length > MAX_CHANNELS || pubs.some((p) => typeof p !== "string" || !PUBLICATION_ID_RE.test(p))) {
        return bad("Choose at least one valid sales channel.");
      }
      body.publicationIds = pubs;
    } else if (body.action === "delete") {
      if (body.confirm !== true) return NextResponse.json({ success: false, code: "confirmation_required", message: "Deletion must be confirmed." }, { status: 400 });
    } else {
      return bad("Unknown action.");
    }

    const results = [];
    let limited = false;
    for (const id of ids) {
      if (!limited) {
        const allowed = await checkRateLimit(`product-writes:${user._id}`, PRODUCT_WRITE_LIMIT);
        limited = !allowed.allowed;
      }
      if (limited) {
        results.push({ id, ok: false, code: "rate_limited", message: "Too many product changes right now. Try the rest again later." });
        continue;
      }
      try {
        const result =
          body.action === "delete"
            ? await deleteProduct(user._id, id)
            : body.action === "publish"
              ? await changeProductChannels(user._id, id, { add: body.publicationIds })
              : body.action === "unpublish"
                ? await changeProductChannels(user._id, id, { remove: body.publicationIds })
                : await updateProduct(user._id, id, { status: STATUSES[body.status] });
        results.push({ id, ok: true, title: result.product?.title || null });
      } catch (error) {
        if (!(error instanceof ProductServiceError)) logError(req, "bulk_product_action_failed", error, { message: false });
        results.push({
          id,
          ok: false,
          code: error instanceof ProductServiceError ? error.code : "server_error",
          message: error instanceof ProductServiceError ? error.message : "Something went wrong.",
        });
      }
    }

    const succeeded = results.filter((r) => r.ok).length;
    const failed = results.length - succeeded;
    const what = LABEL[body.action === "status" ? body.status : body.action];
    await notify(
      user._id,
      failed ? (succeeded ? "info" : "error") : "success",
      `${succeeded} of ${results.length} product${results.length === 1 ? "" : "s"} ${what}`,
      failed ? `${failed} could not be changed. Open the products to see why.` : "",
    );
    return NextResponse.json({ success: failed === 0, succeeded, failed, results }, { status: failed && !succeeded ? 422 : 200 });
  } catch (error) {
    logError(req, "bulk_product_action_failed", error, { message: false });
    return NextResponse.json({ success: false, code: "server_error", message: "Something went wrong. Please try again." }, { status: 500 });
  }
}
