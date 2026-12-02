import { darazRoute } from "@/lib/daraz/http";
import { disconnect } from "@/lib/daraz/service";

// Removes the user's Daraz shop and everything synced from it. Daraz has no
// API to revoke a seller's authorization; SmartSell deletes its tokens, and
// the seller can also remove the app in Daraz Seller Center.
export const POST = darazRoute(async (req, { user }) => ({ removed: await disconnect(user._id) }), { name: "disconnect" });
