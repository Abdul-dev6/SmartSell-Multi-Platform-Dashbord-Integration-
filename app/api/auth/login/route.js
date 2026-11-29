import UserSchema from "@/models/User";
import connectDB from "@/lib/mongodb";
import { NextResponse } from "next/server";
import { generateToken, setSessionCookie } from "@/lib/jwt";
import { normalizeEmail, readJsonBody } from "@/lib/auth/credentials";
import { checkPassword, hashPassword, passwordTooLong } from "@/lib/auth/password";
import { safeNextPath } from "@/lib/auth/nextPath";
import {
  checkRateLimit,
  getClientIp,
  rateLimitedResponse,
} from "@/lib/rateLimit";
import { logError } from "@/lib/observability/log";

const invalidCredentials = () =>
  NextResponse.json({ message: "Invalid email or password" }, { status: 401 });

export async function POST(req) {
  const body = await readJsonBody(req);
  const email = normalizeEmail(body?.email);
  const password = typeof body?.password === "string" ? body.password : "";

  if (!email || !password) {
    return NextResponse.json(
      { message: "All fields are required" },
      { status: 400 },
    );
  }

  if (passwordTooLong(password)) {
    return invalidCredentials();
  }

  try {
    await connectDB();

    // Per address and IP (stops one client hammering an account) and per
    // address alone (caps guessing spread across many IPs).
    for (const [key, limit, windowSeconds] of [
      [`login:${getClientIp(req)}:${email}`, 10, 15 * 60],
      [`login-email:${email}`, 30, 60 * 60],
    ]) {
      const result = await checkRateLimit(key, { limit, windowSeconds });
      if (!result.allowed) {
        return rateLimitedResponse(NextResponse, result.retryAfter);
      }
    }

    const user = await UserSchema.findOne({ email }).select("+password +role");

    // Always runs a full bcrypt comparison, so an unknown email takes as long
    // to answer as a wrong password.
    const { ok, needsRehash } = await checkPassword(password, user?.password);

    if (user && !user.password) {
      return NextResponse.json(
        { message: "This account uses Google or GitHub sign-in" },
        { status: 401 },
      );
    }
    if (!user || !ok) {
      return invalidCredentials();
    }

    // An account being deleted no longer exists as far as sign-in goes.
    if (user.status === "deleting") {
      return invalidCredentials();
    }

    // Said only after a correct password, so it can't be used to find out
    // whether an address has an account.
    if (user.status === "suspended") {
      return NextResponse.json(
        { code: "account_suspended", message: "This account is suspended. Contact support if you think this is a mistake." },
        { status: 403 },
      );
    }

    if (needsRehash) {
      // Upgrade older, cheaper hashes now that the password is known.
      await UserSchema.updateOne(
        { _id: user._id, password: user.password },
        { $set: { password: await hashPassword(password) } },
      ).catch((error) => logError(req, "password_rehash_failed", error, { message: false }));
    }

    await UserSchema.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } }).catch((error) =>
      logError(req, "last_login_update_failed", error, { message: false }),
    );

    // Admins go to /admin and sellers to /dashboard; a requested page is
    // honoured only if the role may open it.
    const role = user.role === "admin" ? "admin" : "seller";
    const res = NextResponse.json(
      { message: "Login successful", redirectTo: safeNextPath(body?.next, role) },
      { status: 200 },
    );
    return setSessionCookie(res, generateToken(user));
  } catch (error) {
    logError(req, "Login error", error);
    return NextResponse.json(
      { message: "Internal Server Error" },
      { status: 500 },
    );
  }
}
