// The only way to make a user an admin, or remove the role. Nothing in the
// app (no API, form or sign-up flow) can set or change a role.
//
// Usage:
//   node --env-file=.env scripts/set-admin.js <email>            # grant admin
//   node --env-file=.env scripts/set-admin.js <email> --remove   # back to seller
//
// Writes an audit entry (actor "cli") for every change. Prints the user id,
// not the email address.

// CommonJS: package.json has no "type": "module", so a .js script runs as CJS.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const mongoose = require("mongoose");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Works on the raw collections: role is immutable in the app's User model,
// which is what keeps every app code path from changing it.
async function setAdminRole(db, { email, remove = false, now = new Date() }) {
  const normalized = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!normalized || normalized.length > 254 || !EMAIL_RE.test(normalized)) {
    return { ok: false, code: "invalid_email", message: "Give the account's email address." };
  }
  const users = db.collection("users");
  const user = await users.findOne({ email: normalized }, { projection: { _id: 1, role: 1, status: 1 } });
  if (!user) return { ok: false, code: "not_found", message: "No account with that email address." };

  const isAdmin = user.role === "admin";
  if (!remove && isAdmin) return { ok: true, changed: false, userId: String(user._id), role: "admin" };
  if (remove && !isAdmin) return { ok: true, changed: false, userId: String(user._id), role: "seller" };
  if (!remove && user.status === "suspended") {
    return { ok: false, code: "suspended", message: "This account is suspended. Unsuspend it before granting admin." };
  }

  const role = remove ? "seller" : "admin";
  await users.updateOne({ _id: user._id }, { $set: { role, updatedAt: now } });
  await db.collection("adminauditlogs").insertOne({
    admin: null,
    actor: "cli",
    action: remove ? "role.revoke" : "role.grant",
    target: user._id,
    at: now,
  });
  return { ok: true, changed: true, userId: String(user._id), role };
}

async function main(argv) {
  const args = argv.slice(2);
  const remove = args.includes("--remove");
  const unknown = args.filter((a) => a.startsWith("--") && a !== "--remove");
  const positional = args.filter((a) => !a.startsWith("--"));
  if (unknown.length || positional.length !== 1) {
    console.error("Usage: node --env-file=.env scripts/set-admin.js <email> [--remove]");
    return 2;
  }
  if (!process.env.MONGODB_URI) {
    console.error("MONGODB_URI is not set (run with --env-file=.env).");
    return 2;
  }

  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  try {
    const result = await setAdminRole(mongoose.connection.db, { email: positional[0], remove });
    if (!result.ok) {
      console.error(`Not changed: ${result.message}`);
      return 1;
    }
    console.log(
      result.changed
        ? `OK: user ${result.userId} is now ${result.role === "admin" ? "an admin" : "a seller"} (audit entry written).`
        : `No change: user ${result.userId} is already ${result.role === "admin" ? "an admin" : "a seller"}.`,
    );
    return 0;
  } finally {
    await mongoose.disconnect();
  }
}

module.exports = { setAdminRole };

if (require.main === module) {
  main(process.argv)
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(`Failed: ${error.name}${error.code ? ` (${error.code})` : ""}`);
      process.exit(1);
    });
}
