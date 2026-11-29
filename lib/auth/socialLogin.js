import { NextResponse } from "next/server";
import { auth } from "@/auth";
import connectDB from "@/lib/mongodb";
import User from "@/models/User";
import { generateToken, setSessionCookie } from "@/lib/jwt";
import { normalizeEmail } from "@/lib/auth/credentials";
import { homeFor } from "@/lib/auth/nextPath";
import { unverifiedEmailRedirect } from "@/lib/auth/verifiedEmail";
import { logError } from "@/lib/observability/log";

// NextAuth handles the Google/GitHub sign-in; this turns its session into
// SmartSell's JWT session cookie, which is what every protected route checks.
export async function completeSocialLogin(req, provider) {
  try {
    const session = await auth();
    const email = normalizeEmail(session?.user?.email);

    if (!email) {
      return NextResponse.redirect(
        new URL(`/Login?error=${provider}_email_required`, req.url),
      );
    }

    // Only sessions whose sign-in passed the verified-email check (auth.js)
    // may sign in or link to an existing account by email. This also turns
    // away NextAuth sessions issued before that check existed.
    if (session.emailVerified !== true) {
      return NextResponse.redirect(new URL(unverifiedEmailRedirect(provider), req.url));
    }

    await connectDB();
    let user = await User.findOne({ email }).select("+role");
    if (!user) {
      // Only these two fields: role and status always take their defaults.
      user = await User.create({
        name: session.user.name,
        email,
      });
    }

    if (user.status === "deleting") {
      return NextResponse.redirect(new URL(`/Login?error=${provider}_login_failed`, req.url));
    }
    if (user.status === "suspended") {
      return NextResponse.redirect(new URL("/Login?error=account_suspended", req.url));
    }

    await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } }).catch((error) =>
      logError(req, "last_login_update_failed", error, { message: false }),
    );

    const response = NextResponse.redirect(new URL(homeFor(user.role), req.url));
    return setSessionCookie(response, generateToken(user));
  } catch (error) {
    // No message: MongoDB duplicate-key errors quote the email address.
    logError(req, "social_login_failed", error, { message: false, provider });
    return NextResponse.redirect(
      new URL(`/Login?error=${provider}_login_failed`, req.url),
    );
  }
}
