import { NextResponse } from "next/server";
import User from "@/models/User";
import { requireUser } from "@/lib/auth/GetCurrentUser";
import { readJsonBody } from "@/lib/auth/credentials";
import { logError } from "@/lib/observability/log";
import { withNotification } from "@/lib/notifyRoute";

const MAX_NAME = 80;

async function profileOf(user) {
  const hasPassword = Boolean(await User.exists({ _id: user._id, password: { $exists: true, $ne: null } }));
  const isAdmin = Boolean(await User.exists({ _id: user._id, role: "admin" }));
  return {
    name: user.name || null,
    email: user.email,
    createdAt: user.createdAt,
    signInMethod: hasPassword ? "password" : "google_or_github",
    // Only decides whether the UI shows admin links; admin pages and APIs
    // check the role on the server (lib/auth/requireAdmin.js).
    isAdmin,
  };
}

// The signed-in user's own profile (never the password hash).
export async function GET(req) {
  try {
    const { user, response } = await requireUser(req);
    if (response) return response;
    return NextResponse.json({ success: true, user: await profileOf(user) });
  } catch (error) {
    logError(req, "Current user error", error);
    return NextResponse.json({ success: false, message: "Could not load your profile." }, { status: 500 });
  }
}

// Updates the profile: { name }. The email is the sign-in identity and is
// not changed here.
async function handlePATCH(req) {
  try {
    const { user, response } = await requireUser(req);
    if (response) return response;

    const body = (await readJsonBody(req)) || {};
    const errors = {};
    const set = {};

    if (body.name !== undefined) {
      const name = typeof body.name === "string" ? body.name.trim() : null;
      if (name === null || name.length > MAX_NAME) errors.name = `Name must be text of at most ${MAX_NAME} characters.`;
      else set.name = name;
    }

    if (Object.keys(errors).length) {
      return NextResponse.json({ success: false, message: Object.values(errors)[0], errors }, { status: 400 });
    }
    if (!Object.keys(set).length) {
      return NextResponse.json({ success: false, message: "No changes to save." }, { status: 400 });
    }

    const updated = await User.findOneAndUpdate(
      { _id: user._id },
      { $set: set },
      { returnDocument: "after", runValidators: true },
    ).select("-password");
    return NextResponse.json({ success: true, user: await profileOf(updated) });
  } catch (error) {
    logError(req, "Update profile error", error);
    return NextResponse.json({ success: false, message: "Could not save your profile." }, { status: 500 });
  }
}

export const PATCH = withNotification(handlePATCH, () => ({ success: "Profile updated", failure: "Profile not updated" }));
