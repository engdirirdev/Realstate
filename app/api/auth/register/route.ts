import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { checkRateLimit, getClientIdentifier, createRateLimitResponse } from "@/lib/rate-limiter";
import {
  verifyRealEmailServer,
  validateSomaliPhone,
  validateStrongPassword,
  validateUsernameFormat,
  assertUniqueUserIdentity,
} from "@/lib/server/identity-validation";

export async function POST(request: NextRequest) {
  try {
    const clientId = getClientIdentifier(request);
    const rateCheck = checkRateLimit(`register:${clientId}`, { limit: 10, windowSeconds: 60 });
    if (!rateCheck.allowed) {
      return createRateLimitResponse(rateCheck);
    }

    const body = await request.json();
    const { name, username, email, password, phone } = body;

    if (!name || !username || !email || !password) {
      return NextResponse.json({ success: false, error: "Name, username, email, and password are required." }, { status: 400 });
    }

    const usernameCheck = validateUsernameFormat(username);
    if (!usernameCheck.valid) {
      return NextResponse.json({ success: false, error: usernameCheck.error }, { status: 400 });
    }

    const pwdCheck = validateStrongPassword(password);
    if (!pwdCheck.valid) {
      return NextResponse.json({ success: false, error: pwdCheck.error }, { status: 400 });
    }

    // 1. Validate real, existing email
    const emailCheck = await verifyRealEmailServer(email);
    if (!emailCheck.valid) {
      return NextResponse.json({ success: false, error: emailCheck.error }, { status: 400 });
    }

    // 2. Validate Somali phone number (+252 + 9 digits starting with 61-66, 90, 77)
    const phoneCheck = validateSomaliPhone(phone, { required: false });
    if (!phoneCheck.valid) {
      return NextResponse.json({ success: false, error: phoneCheck.error }, { status: 400 });
    }

    const cleanEmail = emailCheck.normalized;
    const cleanPhone = phoneCheck.normalized;
    const cleanName = name.trim();
    const cleanUsername = usernameCheck.normalized;

    // 3. Enforce global cross-portal uniqueness (username, email & phone across ALL roles)
    const uniqueCheck = await assertUniqueUserIdentity({
      username: cleanUsername,
      email: cleanEmail,
      phone: cleanPhone,
    });
    if (!uniqueCheck.ok) {
      return NextResponse.json({ success: false, error: uniqueCheck.error }, { status: 409 });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const user = await prisma.user.create({
      data: {
        name: cleanName,
        username: cleanUsername,
        email: cleanEmail,
        password: hashedPassword,
        phone: cleanPhone,
        role: "CUSTOMER",
      },
    });

    return NextResponse.json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        username: user.username,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    console.error("Registration error:", error);
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
  }
}
