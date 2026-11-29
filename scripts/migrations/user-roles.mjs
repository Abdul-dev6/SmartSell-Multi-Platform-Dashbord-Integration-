// Roles migration (idempotent). Gives every user without a role the
// "seller" role, and every user without a status the "active" status.
// Never changes a role or status that is already set, so existing admins
// stay admins. Prints counts only, never email addresses.
//
// Usage:
//   node --env-file=.env scripts/migrations/user-roles.mjs           # dry run (report only)
//   node --env-file=.env scripts/migrations/user-roles.mjs --apply   # make changes

import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const mongoose = require("mongoose");

export async function migrateUserRoles(db, { apply = false } = {}) {
  const users = db.collection("users");
  const noRole = { role: { $exists: false } };
  const noStatus = { status: { $exists: false } };
  const [total, missingRole, missingStatus, admins] = await Promise.all([
    users.countDocuments({}),
    users.countDocuments(noRole),
    users.countDocuments(noStatus),
    users.countDocuments({ role: "admin" }),
  ]);
  let rolesSet = 0;
  let statusesSet = 0;
  if (apply) {
    rolesSet = (await users.updateMany(noRole, { $set: { role: "seller" } })).modifiedCount;
    statusesSet = (await users.updateMany(noStatus, { $set: { status: "active" } })).modifiedCount;
  }
  return { total, missingRole, missingStatus, admins, rolesSet, statusesSet };
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) {
  const apply = process.argv.includes("--apply");
  if (!process.env.MONGODB_URI) {
    console.error("MONGODB_URI is not set (run with --env-file=.env).");
    process.exit(2);
  }
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  try {
    const r = await migrateUserRoles(mongoose.connection.db, { apply });
    console.log(`${apply ? "APPLY" : "DRY RUN"}: ${r.total} user(s); ${r.admins} admin(s).`);
    console.log(
      apply
        ? `Set role "seller" on ${r.rolesSet} user(s); set status "active" on ${r.statusesSet} user(s).`
        : `Would set role "seller" on ${r.missingRole} user(s) and status "active" on ${r.missingStatus} user(s).`,
    );
  } finally {
    await mongoose.disconnect();
  }
}
