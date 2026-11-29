import WebhookEvent, {
  WEBHOOK_EVENT_RETENTION_DAYS,
  WEBHOOK_MAX_ATTEMPTS,
} from "@/models/WebhookEvent";
import Shopifystore from "@/models/ShopifyStore";
import { handleWebhookEvent, storablePayload } from "./handlers";
import { logError } from "@/lib/observability/log";
import { recordSyncError } from "@/lib/observability/syncErrors";
import { isAccountSuspended } from "@/lib/auth/accountStatus";

// Topics processed even for a suspended account: uninstalling must still
// disconnect the store and delete its token.
export const ALWAYS_PROCESSED_TOPICS = new Set(["app/uninstalled"]);

const LOCK_MS = 60 * 1000;
const RETENTION_MS = WEBHOOK_EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000;

const toDate = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

// Exponential backoff with jitter: ~1 min, 2, 4 … capped at 1 hour.
export function retryDelayMs(attempts) {
  const base = Math.min(60 * 1000 * 2 ** Math.max(attempts - 1, 0), 60 * 60 * 1000);
  return Math.round(base * (0.8 + Math.random() * 0.4));
}

function safeError(error) {
  return `${error?.name || "Error"}${error?.code ? ` (${error.code})` : ""}`.slice(0, 200);
}

// Stores a verified delivery. Returns { event, duplicate }. A delivery Shopify
// retries carries the same webhook ID and is recognised as a duplicate.
export async function recordWebhookEvent({ webhookId, topic, shop, store, apiVersion, triggeredAt, payload }) {
  const tracksUpdatedAt = /^(products|orders|inventory_levels)\//.test(topic);
  const resourceId =
    topic.startsWith("inventory_levels/")
      ? `${payload?.inventory_item_id}:${payload?.location_id}`
      : payload?.id !== undefined
        ? String(payload.id)
        : undefined;
  try {
    const event = await WebhookEvent.create({
      webhookId,
      topic,
      shop,
      shopifyStore: store._id,
      user: store.user,
      apiVersion,
      triggeredAt: toDate(triggeredAt),
      resourceId,
      resourceUpdatedAt: tracksUpdatedAt ? toDate(payload?.updated_at) : undefined,
      payload: storablePayload(topic, payload),
    });
    return { event, duplicate: false };
  } catch (error) {
    if (error?.code === 11000) {
      return { event: await WebhookEvent.findOne({ webhookId }), duplicate: true };
    }
    throw error;
  }
}

// Atomically takes one event for processing. Also reclaims events whose
// worker stopped (e.g. the function was frozen) once their lock expires.
async function claim(filter) {
  const now = new Date();
  return WebhookEvent.findOneAndUpdate(
    {
      ...filter,
      $or: [
        { status: "pending", nextAttemptAt: { $lte: now }, $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }] },
        { status: "processing", lockedUntil: { $lt: now } },
      ],
    },
    {
      $set: { status: "processing", lockedUntil: new Date(now.getTime() + LOCK_MS) },
      $inc: { attempts: 1 },
    },
    { returnDocument: "after", sort: { nextAttemptAt: 1 } },
  );
}

async function run(event) {
  // Suspended accounts don't sync: the delivery is dropped (with its
  // payload). After unsuspending, the next full sync catches the store up.
  if (!ALWAYS_PROCESSED_TOPICS.has(event.topic) && (await isAccountSuspended(event.user))) {
    await WebhookEvent.deleteOne({ _id: event._id });
    return { status: "dropped" };
  }
  try {
    // With the token: product events re-read the product from Shopify.
    const store = await Shopifystore.findById(event.shopifyStore).select("+accessToken");
    if (!store) {
      throw Object.assign(new Error("Store no longer exists"), { permanent: true });
    }

    const outcome = await handleWebhookEvent(event, store);
    await WebhookEvent.updateOne(
      { _id: event._id },
      {
        $set: {
          status: "completed",
          outcome,
          processedAt: new Date(),
          lastError: null,
          expiresAt: new Date(Date.now() + RETENTION_MS),
        },
        // The order itself holds what SmartSell keeps; once applied, the
        // stored delivery no longer needs the customer's name and email.
        $unset: { lockedUntil: 1, ...(event.topic.startsWith("orders/") ? { "payload.customer": 1 } : {}) },
      },
    );
    return { status: "completed", outcome };
  } catch (error) {
    const giveUp = error?.permanent || event.attempts >= WEBHOOK_MAX_ATTEMPTS;
    logError(null, giveUp ? "webhook_event_failed" : "webhook_event_retry_scheduled", error, {
      message: false,
      webhookId: event.webhookId,
      topic: event.topic,
      shop: event.shop,
      attempt: event.attempts,
    });
    await WebhookEvent.updateOne(
      { _id: event._id },
      {
        $set: giveUp
          ? { status: "failed", lastError: safeError(error), expiresAt: new Date(Date.now() + RETENTION_MS) }
          : { status: "pending", lastError: safeError(error), nextAttemptAt: new Date(Date.now() + retryDelayMs(event.attempts)) },
        $unset: { lockedUntil: 1 },
      },
    );
    if (giveUp) {
      await recordSyncError({ marketplace: "shopify", kind: "webhook", user: event.user, connection: event.shopifyStore, error });
    }
    return { status: giveUp ? "failed" : "retry_scheduled" };
  }
}

// Processes one specific event if it is due and not held by another worker.
export async function processWebhookEvent(eventId) {
  const event = await claim({ _id: eventId });
  return event ? run(event) : { status: "not_claimed" };
}

// Drains due events (oldest first) until the limit or the deadline.
export async function processDueEvents({ limit = 25, deadline = Date.now() + 20000, storeIds } = {}) {
  const filter = storeIds ? { shopifyStore: { $in: storeIds } } : {};
  const summary = { processed: 0, completed: 0, retrying: 0, failed: 0 };

  while (summary.processed < limit && Date.now() < deadline) {
    const event = await claim(filter);
    if (!event) break;
    const result = await run(event);
    summary.processed += 1;
    if (result.status === "completed") summary.completed += 1;
    else if (result.status === "failed") summary.failed += 1;
    else if (result.status === "dropped") summary.dropped = (summary.dropped || 0) + 1;
    else summary.retrying += 1;
  }
  return summary;
}
