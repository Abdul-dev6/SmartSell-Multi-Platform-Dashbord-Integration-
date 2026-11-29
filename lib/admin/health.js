import connectDB from "@/lib/mongodb";
import SyncError from "@/models/SyncError";

// Recent sync and webhook errors: marketplace, user id, error type and time.
// No payloads or messages exist in SyncError to begin with.
export async function listRecentErrors({ page = 1, limit = 50 }) {
  await connectDB();
  const [total, rows] = await Promise.all([
    SyncError.estimatedDocumentCount(),
    SyncError.find({})
      .select("marketplace kind outcome user errorType occurredAt")
      .sort({ occurredAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
  ]);
  return {
    total,
    page,
    limit,
    errors: rows.map((row) => ({
      id: String(row._id),
      marketplace: row.marketplace,
      kind: row.kind,
      outcome: row.outcome,
      userId: String(row.user),
      errorType: row.errorType,
      at: row.occurredAt,
    })),
  };
}
