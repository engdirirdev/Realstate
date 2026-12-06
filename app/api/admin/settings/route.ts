import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { dbCache } from "@/lib/cache";

const PUBLIC_SETTING_KEYS = new Set([
  "site_name",
  "contact_email",
  "contact_phone",
  "contact_address",
  "contact_hours",
  "company_description",
  "social_facebook",
  "social_twitter",
  "social_instagram",
  "social_linkedin",
  "currency",
  "enable_ai_chat",
  "executive_team_members",
]);

export async function GET() {
  try {
    const session = await auth();
    const isAdmin = (session?.user as any)?.role === "ADMIN";

    const settingsList = await prisma.systemSetting.findMany();
    const settingsMap: Record<string, string> = {};
    settingsList.forEach((s) => {
      if (isAdmin || PUBLIC_SETTING_KEYS.has(s.key)) {
        settingsMap[s.key] = s.value;
      }
    });
    return NextResponse.json({ success: true, settings: settingsMap });
  } catch (error) {
    console.error("[GET /api/admin/settings]", error);
    return NextResponse.json({ success: false, error: "Failed to fetch settings" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session || (session.user as any)?.role !== "ADMIN") {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    if (!body || typeof body !== "object") {
      return NextResponse.json({ success: false, error: "Invalid settings payload" }, { status: 400 });
    }

    const entries = Object.entries(body);
    if (entries.length > 0) {
      await prisma.$transaction(
        entries.map(([key, value]) =>
          prisma.systemSetting.upsert({
            where: { key },
            update: { value: String(value) },
            create: { key, value: String(value) },
          })
        )
      );
    }

    dbCache.invalidateTags(["settings"]);
    revalidatePath("/", "layout");
    revalidatePath("/about");
    revalidatePath("/contact");
    revalidatePath("/customer/contact");
    revalidatePath("/admin/settings");

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[POST /api/admin/settings]", error);
    return NextResponse.json({ success: false, error: "Failed to update settings" }, { status: 500 });
  }
}
