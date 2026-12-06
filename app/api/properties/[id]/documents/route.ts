import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAuthenticatedUser, requireAuth, forbiddenResponse } from "@/lib/auth-guards";
import { canManageProperty } from "@/lib/rbac";
import { invalidatePropertyCache } from "@/lib/cache";
import { cachedJsonResponse, CACHE_PROFILES } from "@/lib/api-cache";

type Props = { params: Promise<{ id: string }> };

function isSafeDocumentUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  return trimmed.startsWith("/uploads/") || /^https:\/\//i.test(trimmed);
}

// GET /api/properties/[id]/documents
export async function GET(request: NextRequest, { params }: Props) {
  try {
    const { id } = await params;
    const property = await prisma.property.findUnique({
      where: { id },
      select: { id: true, status: true, isActive: true, managerId: true },
    });

    if (!property) {
      return NextResponse.json({ error: "Property not found." }, { status: 404 });
    }

    const isPublic =
      (property.status === "APPROVED" || property.status === "PUBLISHED") && property.isActive;
    if (!isPublic) {
      const user = await getAuthenticatedUser();
      if (!user || !canManageProperty(user, property)) {
        return NextResponse.json({ error: "Property not found." }, { status: 404 });
      }
    }

    const documents = await prisma.propertyDocument.findMany({
      where: { propertyId: id },
      orderBy: { createdAt: "desc" },
    });
    return cachedJsonResponse(
      request,
      { success: true, documents },
      { profile: isPublic ? CACHE_PROFILES.PUBLIC_SHORT : CACHE_PROFILES.PRIVATE_NO_CACHE }
    );
  } catch (error) {
    console.error("[GET /api/properties/[id]/documents]", error);
    return NextResponse.json({ error: "Failed to fetch documents" }, { status: 500 });
  }
}

// POST /api/properties/[id]/documents
export async function POST(request: NextRequest, { params }: Props) {
  try {
    const authResult = await requireAuth();
    if (authResult.response) {
      return authResult.response;
    }
    const { user } = authResult;

    const { id } = await params;
    const property = await prisma.property.findUnique({
      where: { id },
      select: { id: true, managerId: true },
    });

    if (!property) {
      return NextResponse.json({ error: "Property not found." }, { status: 404 });
    }

    if (!canManageProperty(user, property)) {
      return forbiddenResponse("Forbidden. You cannot attach documents to this property.");
    }

    const { title, fileUrl, fileType } = await request.json();

    if (!title || !fileUrl) {
      return NextResponse.json({ error: "Title and file URL are required." }, { status: 400 });
    }

    const cleanUrl = String(fileUrl).trim();
    if (!isSafeDocumentUrl(cleanUrl)) {
      return NextResponse.json(
        { error: "Document URL must be a valid /uploads/ path or https:// URL." },
        { status: 400 }
      );
    }

    const doc = await prisma.propertyDocument.create({
      data: {
        propertyId: id,
        title: String(title).trim().slice(0, 200),
        fileUrl: cleanUrl,
        fileType: fileType ? String(fileType).trim().toUpperCase().slice(0, 16) : "PDF",
      },
    });

    await invalidatePropertyCache(id);

    return NextResponse.json({ success: true, document: doc });
  } catch (error) {
    console.error("[POST /api/properties/[id]/documents]", error);
    return NextResponse.json({ error: "Failed to add document" }, { status: 500 });
  }
}
