import ShopifyStore from "@/models/ShopifyStore";
import EbayAccount from "@/models/EbayAccount";
import AmazonAccount from "@/models/AmazonAccount";

// Connection metadata only: marketplace, status and dates. No store
// identifiers (shop domain, eBay username, Amazon seller ID), no tokens and
// nothing the connection synced. Each query names the fields it reads.
export const MARKETPLACES = [
  {
    marketplace: "shopify",
    Model: ShopifyStore,
    connected: { status: "active" },
    fields: "user status connectedAt disconnectedAt lastSyncAt lastSyncStatus",
  },
  {
    marketplace: "ebay",
    Model: EbayAccount,
    connected: { status: { $in: ["active", "reauth_required"] } },
    fields: "user environment status connectedAt disconnectedAt lastSyncAt lastSyncStatus",
  },
  {
    marketplace: "amazon",
    Model: AmazonAccount,
    connected: { status: { $in: ["active", "reconnect_required"] } },
    fields: "user environment status connectedAt lastSyncAt lastSuccessfulSyncAt",
  },
];

export async function connectedCounts() {
  const counts = await Promise.all(MARKETPLACES.map(({ Model, connected }) => Model.countDocuments(connected)));
  return Object.fromEntries(MARKETPLACES.map(({ marketplace }, i) => [marketplace, counts[i]]));
}

// { userId: ["shopify", "amazon"] } for the given users' connected marketplaces.
export async function connectedMarketplacesByUser(userIds) {
  const result = Object.fromEntries(userIds.map((id) => [String(id), []]));
  if (!userIds.length) return result;
  await Promise.all(
    MARKETPLACES.map(async ({ marketplace, Model, connected }) => {
      const owners = await Model.distinct("user", { ...connected, user: { $in: userIds } });
      for (const owner of owners) {
        const list = result[String(owner)];
        if (list && !list.includes(marketplace)) list.push(marketplace);
      }
    }),
  );
  for (const list of Object.values(result)) list.sort();
  return result;
}

// All of one user's connections (including disconnected ones), as plain
// allowlisted objects plus the internal id used to look up sync errors.
export async function connectionsOf(userId) {
  const lists = await Promise.all(
    MARKETPLACES.map(async ({ marketplace, Model, fields }) => {
      const rows = await Model.find({ user: userId }).select(fields).sort({ connectedAt: -1 }).lean();
      return rows.map((row) => ({
        _id: row._id,
        marketplace,
        environment: row.environment || null,
        status: row.status || null,
        connectedAt: row.connectedAt || null,
        disconnectedAt: row.disconnectedAt || null,
        lastSyncAt: row.lastSyncAt || null,
        // Shopify and eBay record a status; Amazon records when its last
        // fully successful sync was.
        lastSyncStatus: row.lastSyncStatus || null,
        lastSuccessfulSyncAt: row.lastSuccessfulSyncAt || null,
      }));
    }),
  );
  return lists.flat();
}
