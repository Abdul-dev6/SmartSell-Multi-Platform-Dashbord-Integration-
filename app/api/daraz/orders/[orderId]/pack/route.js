import { darazRoute, orderIdSchema, orderItemsSchema, parse, readBody } from "@/lib/daraz/http";
import { packOrder } from "@/lib/daraz/service";

// { orderItemIds?: [...] } (default: every item of the order)
export const POST = darazRoute(
  async (req, { user, params }) => ({
    order: await packOrder(user._id, parse(orderIdSchema, params.orderId), parse(orderItemsSchema, await readBody(req)).orderItemIds),
  }),
  { name: "order_pack", write: true },
);
