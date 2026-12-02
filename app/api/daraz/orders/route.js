import { darazRoute, listOrdersSchema, parse, queryObject } from "@/lib/daraz/http";
import { listOrders } from "@/lib/daraz/service";

// ?status= &from=YYYY-MM-DD &to=YYYY-MM-DD &page= &limit=
export const GET = darazRoute(
  async (req, { user }) => {
    const q = parse(listOrdersSchema, queryObject(req));
    const from = q.from ? new Date(`${q.from}T00:00:00Z`) : null;
    const to = q.to ? new Date(`${q.to}T23:59:59.999Z`) : null;
    return listOrders(user._id, { ...q, from, to });
  },
  { name: "orders_list" },
);
