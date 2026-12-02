import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth/GetCurrentUser";
import { checkRateLimit } from "@/lib/rateLimit";
import { DarazServiceError } from "@/lib/daraz/service";
import { DarazConfigError } from "@/lib/daraz/config";
import { logError } from "@/lib/observability/log";

// Shared by the /api/daraz/* routes: signs the user in, validates input with
// zod, rate-limits writes and turns errors into clean JSON. Every service call
// receives the signed-in user's id, so no route can reach another seller's shop.

export const json = (body, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export class InputError extends Error {
  constructor(issues) {
    super(issues[0]?.message || "Invalid input.");
    this.name = "InputError";
    this.issues = issues;
  }
}

export function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new InputError(result.error.issues.map((i) => ({ field: i.path.join(".") || null, message: i.message })));
  }
  return result.data;
}

export async function readBody(req) {
  try {
    const body = await req.json();
    return body && typeof body === "object" ? body : {};
  } catch {
    return {};
  }
}

const WRITE_LIMIT = { limit: 60, windowSeconds: 10 * 60 };

// handler(req, { user, params }) → plain object (sent as JSON) or a Response.
export function darazRoute(handler, { name, write = false } = {}) {
  return async (req, context = {}) => {
    try {
      const { user, response } = await requireUser(req);
      if (response) return response;
      if (write) {
        const limit = await checkRateLimit(`daraz-writes:${user._id}`, WRITE_LIMIT);
        if (!limit.allowed) return json({ success: false, code: "rate_limited", message: "Too many Daraz changes right now. Try again shortly." }, 429);
      }
      const params = context.params ? await context.params : {};
      const result = await handler(req, { user, params });
      return result instanceof Response ? result : json({ success: true, ...result });
    } catch (error) {
      if (error instanceof InputError) return json({ success: false, code: "validation", message: error.message, errors: error.issues }, 400);
      if (error instanceof DarazServiceError) {
        return json({ success: false, code: error.code, message: error.message, ...(error.requestId ? { requestId: error.requestId } : {}) }, error.status);
      }
      if (error instanceof DarazConfigError) {
        logError(req, `daraz_${name}_not_configured`, null);
        return json({ success: false, code: "not_configured", message: "Daraz is not configured on the server yet." }, 503);
      }
      logError(req, `daraz_${name}_failed`, error, { message: false });
      return json({ success: false, code: "server_error", message: "Something went wrong. Please try again." }, 500);
    }
  };
}

// ── Input schemas ────────────────────────────────────────────────────────
const money = z.coerce.number().min(0, "Price can't be negative").max(10000000, "Price is too high");
const qty = z.coerce.number().int("Stock must be a whole number").min(0, "Stock can't be negative").max(1000000, "Stock is too high");
const text = (max) => z.string().trim().max(max);
const sellerSku = z.string().trim().min(1, "SKU is required").max(200).regex(/^[A-Za-z0-9._\-/ ]+$/, "SKU may only contain letters, numbers, spaces and . _ - /");
const imageUrl = z.string().trim().url("Images must be valid URLs").refine((u) => u.startsWith("https://"), "Image URLs must start with https://");

export const itemIdSchema = z.string().regex(/^\d{1,20}$/, "Invalid product id");
export const orderIdSchema = z.string().regex(/^\d{1,20}$/, "Invalid order id");

export const listProductsSchema = z.object({
  search: text(100).optional().default(""),
  status: z.enum(["all", "active", "inactive", "deleted", "pending", "rejected"]).optional().default("all"),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

const skuSchema = z.object({
  sellerSku,
  skuId: z.string().max(40).optional(),
  color: text(60).optional(),
  size: text(30).optional(),
  price: money,
  specialPrice: money.optional(),
  quantity: qty,
});

const packageSchema = z
  .object({
    weight: z.coerce.number().positive("Weight must be more than 0").max(300),
    length: z.coerce.number().positive().max(300),
    width: z.coerce.number().positive().max(300),
    height: z.coerce.number().positive().max(300),
  })
  .partial();

export const productSchema = z.object({
  name: text(255).min(3, "Name must be at least 3 characters"),
  category: z.string().trim().regex(/^\d{1,12}$/, "Category must be a Daraz category id (numbers)"),
  brand: text(100).optional().default("No Brand"),
  description: text(25000).optional().default(""),
  images: z.array(imageUrl).max(8, "At most 8 images").optional().default([]),
  skus: z.array(skuSchema).min(1, "Add at least one variant").max(50),
  packageInfo: packageSchema.optional(),
});

export const productUpdateSchema = productSchema.partial().refine((v) => Object.keys(v).length > 0, "Nothing to change");

export const priceStockSchema = z.object({
  skus: z
    .array(
      z
        .object({ sellerSku, price: money.optional(), specialPrice: money.optional(), quantity: qty.optional() })
        .refine((s) => s.price !== undefined || s.specialPrice !== undefined || s.quantity !== undefined, "Change a price or stock value"),
    )
    .min(1)
    .max(50),
});

export const removeSchema = z.object({ sellerSkus: z.array(sellerSku).max(50).optional() });

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates must be YYYY-MM-DD");
export const listOrdersSchema = z.object({
  status: z.enum(["all", "pending", "packed", "ready_to_ship", "shipped", "delivered", "canceled", "returned", "failed"]).optional().default("all"),
  from: day.optional(),
  to: day.optional(),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

export const orderItemsSchema = z.object({ orderItemIds: z.array(z.string().regex(/^\d{1,20}$/)).max(100).optional() });
export const cancelSchema = orderItemsSchema.extend({ reasonId: z.coerce.number().int() });

export const queryObject = (req) => Object.fromEntries(req.nextUrl.searchParams.entries());
