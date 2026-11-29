import User from "@/models/User";
import { checkPassword, passwordTooLong } from "@/lib/auth/password";
import { normalizeEmail } from "@/lib/auth/credentials";

// A Google/GitHub sign-in counts as re-authentication for this long.
export const SOCIAL_REAUTH_WINDOW_MS = 10 * 60 * 1000;

// Checks that the person asking is the account holder right now:
//  - password accounts: the current password;
//  - Google/GitHub accounts: a NextAuth sign-in in the last 10 minutes,
//    with a provider-verified email that matches the account.
// Returns { ok: true } or { ok: false, code, message }.
export async function verifyReauth(user, { password, getSocialSession, now = Date.now() }) {
  const withHash = await User.findById(user._id).select("+password").lean();
  if (withHash?.password) {
    if (typeof password !== "string" || !password) {
      return { ok: false, code: "password_required", message: "Enter your password to confirm." };
    }
    if (passwordTooLong(password)) return { ok: false, code: "wrong_password", message: "That password is not correct." };
    const { ok } = await checkPassword(password, withHash.password);
    return ok ? { ok: true, method: "password" } : { ok: false, code: "wrong_password", message: "That password is not correct." };
  }

  const session = await getSocialSession();
  const fresh =
    session?.emailVerified === true &&
    normalizeEmail(session?.user?.email) === user.email &&
    typeof session?.authAt === "number" &&
    now - session.authAt <= SOCIAL_REAUTH_WINDOW_MS &&
    session.authAt <= now + 60 * 1000;
  return fresh
    ? { ok: true, method: "social" }
    : {
        ok: false,
        code: "reauth_required",
        message: "Confirm it's you: sign in again with Google or GitHub (the account you use for SmartSell), then delete within 10 minutes.",
      };
}
