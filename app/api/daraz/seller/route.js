import { darazRoute } from "@/lib/daraz/http";
import { getSeller } from "@/lib/daraz/service";

export const GET = darazRoute(async (req, { user }) => ({ seller: await getSeller(user._id) }), { name: "seller" });
