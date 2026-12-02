import { darazRoute, json } from "@/lib/daraz/http";
import { getAccount } from "@/lib/daraz/service";
import { syncAccount } from "@/lib/daraz/sync";
import { checkRateLimit } from "@/lib/rateLimit";

export const maxDuration = 60;

// "Sync now" for the signed-in seller's own shop; once per minute.
export const POST = darazRoute(
  async (req, { user }) => {
    const limit = await checkRateLimit(`daraz-sync:${user._id}`, { limit: 1, windowSeconds: 60 });
    if (!limit.allowed) {
      return json({ success: false, code: "rate_limited", message: `You can sync once a minute. Try again in ${limit.retryAfter}s.` }, 429);
    }
    const account = await getAccount(user._id);
    const result = await syncAccount(account);
    const ok = result.products.status === "success" && result.orders.status === "success";
    return json({ success: ok, result, message: ok ? "Daraz is up to date." : "Sync finished with errors. Check the Integrations page." }, ok ? 200 : 502);
  },
  { name: "sync_now" },
);
