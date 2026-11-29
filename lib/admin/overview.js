import connectDB from "@/lib/mongodb";
import User from "@/models/User";
import SyncError from "@/models/SyncError";
import { connectedCounts } from "@/lib/admin/connections";

const DAY_MS = 24 * 60 * 60 * 1000;

// Counts only: no user, store or business records.
export async function getOverview({ now = new Date() } = {}) {
  await connectDB();
  const ago = (days) => new Date(now.getTime() - days * DAY_MS);
  const [totalUsers, signups7, signups30, suspendedUsers, connected, failedSyncs24h, failedWebhooks24h] = await Promise.all([
    User.estimatedDocumentCount(),
    User.countDocuments({ createdAt: { $gte: ago(7) } }),
    User.countDocuments({ createdAt: { $gte: ago(30) } }),
    User.countDocuments({ status: "suspended" }),
    connectedCounts(),
    SyncError.countDocuments({ kind: "sync", occurredAt: { $gte: ago(1) } }),
    SyncError.countDocuments({ kind: "webhook", occurredAt: { $gte: ago(1) } }),
  ]);
  return {
    totalUsers,
    signups: { last7Days: signups7, last30Days: signups30 },
    suspendedUsers,
    connectedStores: connected,
    last24Hours: { failedSyncs: failedSyncs24h, failedWebhooks: failedWebhooks24h },
  };
}
