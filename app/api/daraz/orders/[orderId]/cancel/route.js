import { cancelSchema, darazRoute, orderIdSchema, parse, readBody } from "@/lib/daraz/http";
import { cancelOrder } from "@/lib/daraz/service";

// { reasonId, orderItemIds? }
export const POST = darazRoute(
  async (req, { user, params }) => {
    const body = parse(cancelSchema, await readBody(req));
    return { order: await cancelOrder(user._id, parse(orderIdSchema, params.orderId), body.orderItemIds, body.reasonId) };
  },
  { name: "order_cancel", write: true },
);
