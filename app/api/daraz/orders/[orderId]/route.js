import { darazRoute, orderIdSchema, parse } from "@/lib/daraz/http";
import { CANCEL_REASONS, getOrderItems } from "@/lib/daraz/service";

// The order with its items, and the cancellation reasons the UI can offer.
export const GET = darazRoute(
  async (req, { user, params }) => ({ order: await getOrderItems(user._id, parse(orderIdSchema, params.orderId)), cancelReasons: CANCEL_REASONS }),
  { name: "order_get" },
);
