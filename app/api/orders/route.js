import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/GetCurrentUser";
import { listOrders, OrdersInputError, parseOrderQuery } from "@/lib/orders/list";
import { logError } from "@/lib/observability/log";

// The signed-in seller's orders from Shopify, Amazon and Daraz, newest first.
// ?q= &marketplace=all|shopify|amazon|daraz &status=all|unfulfilled|partial|fulfilled|cancelled
// &from=YYYY-MM-DD &to=YYYY-MM-DD &page= &limit=
export async function GET(req) {
  try {
    const { user, response } = await requireUser(req);
    if (response) return response;
    const query = parseOrderQuery(req.nextUrl.searchParams);
    return NextResponse.json({ success: true, ...(await listOrders(user._id, query)) });
  } catch (error) {
    if (error instanceof OrdersInputError) {
      return NextResponse.json({ success: false, field: error.field, message: error.message }, { status: 400 });
    }
    logError(req, "orders_list_failed", error, { message: false });
    return NextResponse.json({ success: false, message: "Could not load orders." }, { status: 500 });
  }
}
