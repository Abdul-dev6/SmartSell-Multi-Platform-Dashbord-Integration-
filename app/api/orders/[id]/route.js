import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/GetCurrentUser";
import { getOrder } from "@/lib/orders/list";
import { logError } from "@/lib/observability/log";

// One of the signed-in seller's orders. ?marketplace=shopify|amazon|daraz
// Another seller's order answers 404, the same as a missing one.
export async function GET(req, { params }) {
  try {
    const { user, response } = await requireUser(req);
    if (response) return response;
    const { id } = await params;
    const order = await getOrder(user._id, req.nextUrl.searchParams.get("marketplace"), id);
    if (!order) return NextResponse.json({ success: false, message: "Order not found" }, { status: 404 });
    return NextResponse.json({ success: true, order });
  } catch (error) {
    logError(req, "order_detail_failed", error, { message: false });
    return NextResponse.json({ success: false, message: "Could not load the order." }, { status: 500 });
  }
}
