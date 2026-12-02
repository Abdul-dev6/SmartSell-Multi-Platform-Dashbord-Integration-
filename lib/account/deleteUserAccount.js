import mongoose from "mongoose";
import connectDB from "@/lib/mongodb";
import User from "@/models/User";
import RateLimit from "@/models/RateLimit";
import ShopifyStore from "@/models/ShopifyStore";
import Product from "@/models/Product";
import Order from "@/models/Order";
import Inventory from "@/models/Inventory";
import WebhookEvent from "@/models/WebhookEvent";
import Expense from "@/models/Expense";
import EbayAccount from "@/models/EbayAccount";
import EbayProduct from "@/models/EbayProduct";
import AmazonAccount from "@/models/AmazonAccount";
import AmazonListing from "@/models/AmazonListing";
import AmazonInventory from "@/models/AmazonInventory";
import AmazonOrder from "@/models/AmazonOrder";
import AmazonFinancialEvent from "@/models/AmazonFinancialEvent";
import AmazonSyncJob from "@/models/AmazonSyncJob";
import AmazonSyncCheckpoint from "@/models/AmazonSyncCheckpoint";
import AmazonOAuthState from "@/models/AmazonOAuthState";
import CalendarEvent from "@/models/CalendarEvent";
import Task from "@/models/Task";
import Notification from "@/models/Notification";
import SyncError from "@/models/SyncError";
import DarazAccount from "@/models/DarazAccount";
import DarazProduct from "@/models/DarazProduct";
import DarazOrder from "@/models/DarazOrder";
import SyncLog from "@/models/SyncLog";
import { classifySyncError } from "@/lib/observability/syncErrors";
import { logError, logInfo } from "@/lib/observability/log";
import { escapeRegex } from "@/lib/admin/validate";

// Every model that holds a user's data, by its `user` field. Data records
// first, connection records (which hold the tokens) last. A test fails if a
// model with a `user` field exists that is not listed here (apart from User
// itself and AdminAuditLog, which records the deletion by id only).
export const USER_OWNED_MODELS = [
  Product,
  Order,
  Inventory,
  WebhookEvent,
  Expense,
  EbayProduct,
  AmazonListing,
  AmazonInventory,
  AmazonOrder,
  AmazonFinancialEvent,
  AmazonSyncJob,
  AmazonSyncCheckpoint,
  AmazonOAuthState,
  CalendarEvent,
  Task,
  Notification,
  SyncError,
  DarazProduct,
  DarazOrder,
  SyncLog,
  ShopifyStore,
  EbayAccount,
  AmazonAccount,
  DarazAccount,
];

const REVOKE_TIMEOUT_MS = 10000;

// Uninstalls SmartSell from each of the user's Shopify stores that still has
// a token, then removes the token. 401 means Shopify already revoked it.
// Our copy is removed whatever Shopify answers.
async function revokeShopify(userId) {
  const stores = await ShopifyStore.find({ user: userId, accessToken: { $exists: true, $ne: null } })
    .select("+accessToken shop")
    .lean();
  if (!stores.length) return "none";

  const outcomes = [];
  for (const store of stores) {
    let outcome;
    try {
      const response = await fetch(`https://${store.shop}/admin/api_permissions/current.json`, {
        method: "DELETE",
        headers: { "X-Shopify-Access-Token": store.accessToken },
        signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
      });
      outcome = response.ok ? "revoked" : response.status === 401 ? "already_revoked" : `failed:${classifySyncError({ status: response.status })}`;
    } catch (error) {
      outcome = `failed:${classifySyncError(error)}`;
    }
    outcomes.push(outcome);
    await ShopifyStore.updateOne({ _id: store._id, user: userId }, { $unset: { accessToken: 1 }, $set: { status: "disconnected", disconnectedAt: new Date() } });
  }
  // The worst outcome across the user's stores.
  return outcomes.find((o) => o.startsWith("failed:")) || (outcomes.includes("revoked") ? "revoked" : "already_revoked");
}

// eBay and Amazon have no API to revoke a seller's authorization: SmartSell
// deletes its stored tokens (the seller can also revoke access in their eBay
// account settings or in Amazon Seller Central).
async function dropEbayTokens(userId) {
  const result = await EbayAccount.updateMany(
    { user: userId },
    { $unset: { refreshTokenEnc: 1, accessTokenEnc: 1, accessTokenExpiresAt: 1 }, $set: { status: "disconnected", disconnectedAt: new Date() } },
  );
  return result.matchedCount ? "not_supported" : "none";
}

async function dropAmazonTokens(userId) {
  const result = await AmazonAccount.updateMany({ user: userId }, { $unset: { refreshTokenEnc: 1 }, $set: { status: "disconnecting" } });
  return result.matchedCount ? "not_supported" : "none";
}

// Permanently deletes a user's account and everything SmartSell holds for
// them. Idempotent and safe to retry: each step can run again, and the User
// document goes last, so a deletion interrupted half-way is finished by
// calling this again (it finds the account in the "deleting" state).
//
// 1. Freeze: status "deleting" and a new session version, so every session
//    ends, sign-in is refused, and syncs and webhooks stop for this user.
// 2. Revoke marketplace access where the API allows it, and delete the tokens.
// 3. Delete every user-owned record (USER_OWNED_MODELS) and the user's
//    rate-limit counters (their keys contain the user id or email address).
// 4. Delete the User document.
//
// Returns { status: "deleted" | "already_deleted", revoke, deleted } with
// no identifiers.
export async function deleteUserAccount(userId) {
  if (!mongoose.isValidObjectId(String(userId))) throw new Error("Invalid user id");
  await connectDB();
  const id = new mongoose.Types.ObjectId(String(userId));

  const user = await User.findOneAndUpdate(
    { _id: id },
    { $set: { status: "deleting" }, $inc: { sessionVersion: 1 } },
    { returnDocument: "after", projection: { email: 1 } },
  ).lean();
  if (!user) return { status: "already_deleted", revoke: null, deleted: {} };

  const revoke = {
    shopify: await revokeShopify(id),
    ebay: await dropEbayTokens(id),
    amazon: await dropAmazonTokens(id),
  };

  const deleted = {};
  for (const Model of USER_OWNED_MODELS) {
    deleted[Model.modelName] = (await Model.deleteMany({ user: id })).deletedCount;
  }
  // Rate-limit counters are keyed "<bucket>:…:<email>" or "<bucket>:<user id>".
  const keyEndings = [String(id), ...(user.email ? [user.email] : [])].map(escapeRegex).join("|");
  deleted.RateLimit = (await RateLimit.deleteMany({ key: { $regex: `:(${keyEndings})$` } })).deletedCount;

  const removed = await User.deleteOne({ _id: id });
  if (!removed.deletedCount) {
    // Deleted concurrently by another call: the end state is the same.
    logInfo(null, "account_deleted_concurrently", {});
  }
  if (Object.values(revoke).some((o) => o.startsWith("failed:"))) {
    logError(null, "account_deletion_revoke_failed", null, { revoke });
  }
  return { status: "deleted", revoke, deleted };
}

// Daily safety net: finishes deletions that stopped part-way (the account is
// left "deleting", with every session already ended, so its owner can't
// retry). Only accounts that have been "deleting" for a while are picked up,
// so a deletion still running is not raced.
export async function finishPendingDeletions({ olderThanMs = 10 * 60 * 1000, limit = 20, now = new Date() } = {}) {
  await connectDB();
  const stalled = await User.find({ status: "deleting", updatedAt: { $lt: new Date(now.getTime() - olderThanMs) } })
    .select("_id")
    .limit(limit)
    .lean();
  let finished = 0;
  for (const { _id } of stalled) {
    try {
      await deleteUserAccount(_id);
      finished += 1;
    } catch (error) {
      logError(null, "pending_deletion_failed", error, { message: false });
    }
  }
  return { pending: stalled.length, finished };
}
