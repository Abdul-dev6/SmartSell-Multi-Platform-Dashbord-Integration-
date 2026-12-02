import { darazRoute, orderIdSchema, orderItemsSchema, parse, readBody } from "@/lib/daraz/http";
import { readyToShip } from "@/lib/daraz/service";

// { orderItemIds?: [...] } (default: every item of the order)
export const POST = darazRoute(
  async (req, { user, params }) => ({
    order: await readyToShip(user._id, parse(orderIdSchema, params.orderId), parse(orderItemsSchema, await readBody(req)).orderItemIds),
  }),
  { name: "order_rts", write: true },
);
