import { NextResponse } from "next/server";
import { isDatabaseConfigured } from "@/lib/db";
import { isEmailConfigured } from "@/lib/email/send";
import { isPhoneAuthAvailable } from "@/lib/auth/sms";

// GET /api/auth/methods -> {apple, email, phone}
//
// Which sign-in buttons the app should show. Public and cacheable: it depends
// only on server configuration. Email counts as available outside production
// without a transport, because there the code is logged to the console.

export const dynamic = "force-dynamic";

export function GET() {
  const email =
    isDatabaseConfigured() && (isEmailConfigured() || process.env.NODE_ENV !== "production");
  return NextResponse.json(
    { apple: true, email, phone: isPhoneAuthAvailable() },
    { headers: { "cache-control": "public, max-age=300" } },
  );
}
