import { darazRoute } from "@/lib/daraz/http";
import { connectionStatus } from "@/lib/daraz/service";

// The Integrations card: connected or not, mode, last sync, counts.
export const GET = darazRoute(async (req, { user }) => connectionStatus(user._id), { name: "status" });
