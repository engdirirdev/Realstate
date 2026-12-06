import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAuthenticatedUser, requireAuth } from "@/lib/auth-guards";
import { canManageProperty } from "@/lib/rbac";
import { cachedDbQuery, invalidatePropertyCache } from "@/lib/cache";
import { cachedJsonResponse, CACHE_PROFILES } from "@/lib/api-cache";
import { syncRentalLifecycle } from "@/lib/transactions";

type Props = { params: Promise<{ id: string }> };

// GET /api/properties/[id]
export async function GET(
  req: NextRequest,
  { params }: Props
) {
  try {
    await syncRentalLifecycle();
    const { id } = await params;
    const property = await cachedDbQuery(
      ["property", id],
      async () => {
        return prisma.property.findUnique({
          where: { id },
          include: {
            images: { orderBy: { order: "asc" } },
          },
        });
      },
      {
        tags: ["properties", `property-${id}`],
        revalidate: 60,
      }
    );

    if (!property) {
      return NextResponse.json(
        { success: false, error: "Property not found." },
        { status: 404 }
      );
    }

    const isPublic =
      (property.status === "APPROVED" || property.status === "PUBLISHED") && property.isActive;
    if (!isPublic) {
      const user = await getAuthenticatedUser();
      if (!user || !canManageProperty(user, property)) {
        return NextResponse.json(
          { success: false, error: "Property not found." },
          { status: 404 }
        );
      }
    }

    // Increment view count asynchronously in background for public views
    if (isPublic) {
      prisma.property
        .update({
          where: { id },
          data: { viewCount: { increment: 1 } },
        })
        .catch(() => {});
    }

    return cachedJsonResponse(
      req,
      { success: true, data: property },
      { profile: isPublic ? CACHE_PROFILES.PUBLIC_SHORT : CACHE_PROFILES.PRIVATE_NO_CACHE }
    );
  } catch (error) {
    console.error("[GET /api/properties/[id]]", error);
    return NextResponse.json(
      { success: false, error: "Failed to fetch property." },
      { status: 500 }
    );
  }
}

// PATCH /api/properties/[id] - update (admin or property manager)
export async function PATCH(
  req: NextRequest,
  { params }: Props
) {
  try {
    const authResult = await requireAuth();
    if (authResult.response) {
      return authResult.response;
    }
    const { user } = authResult;

    const { id } = await params;
    const existing = await prisma.property.findUnique({
      where: { id },
      include: { images: true },
    });

    if (!existing) {
      return NextResponse.json({ success: false, error: "Property not found." }, { status: 404 });
    }

    const isAdmin = user.role === "ADMIN";
    if (!canManageProperty(user, existing)) {
      return NextResponse.json({ success: false, error: "Unauthorized. You cannot edit this property." }, { status: 403 });
    }

    if (!isAdmin && (existing.status === "SOLD" || existing.availabilityStatus === "SOLD")) {
      return NextResponse.json({ success: false, error: "Sold properties cannot be edited." }, { status: 400 });
    }

    const body = await req.json();

    const {
      title,
      description,
      price,
      basePrice,
      companyServiceFee,
      legalTransferFee,
      brokerCommission,
      location,
      city,
      address,
      latitude,
      longitude,
      type,
      bedrooms,
      bathrooms,
      area,
      imageUrl,
      galleryImages,
      submitForReview,
      videoUrl,
      floorPlanUrl,
      virtualTourUrl,
      parking,
      isFurnished,
      lotSize,
      yearBuilt,
      listingType,
      currency,
      isNegotiable,
      rentPeriod,
      securityDeposit,
      typeDetails,
      amenities,
      status: requestedStatus,
      isFeatured,
      rejectionReason,
    } = body;

    const updateData: any = {};

    if (title !== undefined) updateData.title = title;
    if (description !== undefined) updateData.description = description;
    if (basePrice !== undefined && basePrice !== null && basePrice !== "") {
      const numBase = Number(basePrice);
      if (isNaN(numBase) || numBase <= 0) {
        return NextResponse.json({ success: false, error: "Property Base Price must be greater than zero." }, { status: 400 });
      }
      updateData.basePrice = numBase;
    }
    if (companyServiceFee !== undefined && companyServiceFee !== null && companyServiceFee !== "") {
      const numCompany = Number(companyServiceFee);
      if (isNaN(numCompany) || numCompany < 0) {
        return NextResponse.json({ success: false, error: "Company Service Fee cannot be negative." }, { status: 400 });
      }
      updateData.companyServiceFee = numCompany;
    }
    if (legalTransferFee !== undefined && legalTransferFee !== null && legalTransferFee !== "") {
      const numLegal = Number(legalTransferFee);
      if (isNaN(numLegal) || numLegal < 0) {
        return NextResponse.json({ success: false, error: "Legal Transfer & Notarization Fee cannot be negative." }, { status: 400 });
      }
      updateData.legalTransferFee = numLegal;
    }
    if (brokerCommission !== undefined && brokerCommission !== null && brokerCommission !== "") {
      const numBroker = Number(brokerCommission);
      if (isNaN(numBroker) || numBroker < 0) {
        return NextResponse.json({ success: false, error: "Broker Commission cannot be negative." }, { status: 400 });
      }
      updateData.brokerCommission = numBroker;
    }

    // Keep price aligned as total purchase price (base + company + legal)
    const effectiveBase = updateData.basePrice !== undefined ? updateData.basePrice : existing.basePrice;
    const effectiveCompany = updateData.companyServiceFee !== undefined ? updateData.companyServiceFee : (existing.companyServiceFee ?? 300);
    const effectiveLegal = updateData.legalTransferFee !== undefined ? updateData.legalTransferFee : (existing.legalTransferFee ?? 200);

    if (effectiveBase !== null && effectiveBase !== undefined) {
      updateData.price = Number(effectiveBase) + Number(effectiveCompany) + Number(effectiveLegal);
    } else if (price !== undefined) {
      updateData.price = Number(price);
    }
    if (location !== undefined) updateData.location = location || city;
    if (city !== undefined) updateData.city = city;
    if (address !== undefined) updateData.address = address || null;
    if (latitude !== undefined) updateData.latitude = latitude !== null && latitude !== "" ? Number(latitude) : null;
    if (longitude !== undefined) updateData.longitude = longitude !== null && longitude !== "" ? Number(longitude) : null;
    if (type !== undefined) updateData.type = type;
    if (listingType !== undefined) updateData.listingType = listingType;

    const targetType = updateData.type || existing.type;
    if (String(targetType).toUpperCase() === "LAND") {
      updateData.listingType = "FOR_SALE";
      updateData.rentPeriod = null;
      updateData.securityDeposit = null;
      updateData.bedrooms = 0;
    }
    if (currency !== undefined) updateData.currency = String(currency).trim().toUpperCase().slice(0, 8);
    if (isNegotiable !== undefined) updateData.isNegotiable = Boolean(isNegotiable);
    if (rentPeriod !== undefined) updateData.rentPeriod = rentPeriod;
    if (securityDeposit !== undefined) updateData.securityDeposit = securityDeposit !== null && securityDeposit !== "" ? Number(securityDeposit) : null;
    if (bedrooms !== undefined) updateData.bedrooms = Number(bedrooms);
    if (bathrooms !== undefined) updateData.bathrooms = Number(bathrooms);
    if (area !== undefined) updateData.area = Number(area);
    if (parking !== undefined) updateData.parking = Number(parking);
    if (lotSize !== undefined) updateData.lotSize = lotSize !== null && lotSize !== "" ? Number(lotSize) : null;
    if (yearBuilt !== undefined) updateData.yearBuilt = yearBuilt !== null && yearBuilt !== "" ? Number(yearBuilt) : null;
    if (isFurnished !== undefined) updateData.isFurnished = Boolean(isFurnished);
    if (videoUrl !== undefined) updateData.videoUrl = videoUrl || null;
    if (floorPlanUrl !== undefined) updateData.floorPlanUrl = floorPlanUrl || null;
    if (virtualTourUrl !== undefined) updateData.virtualTourUrl = virtualTourUrl || null;

    if (typeDetails !== undefined) {
      updateData.typeDetails = typeof typeDetails === "string" ? typeDetails : JSON.stringify(typeDetails);
    }
    if (amenities !== undefined) {
      updateData.amenities = typeof amenities === "string" ? amenities : JSON.stringify(amenities);
    }

    // Status logic:
    const isCurrentlySold = existing.status === "SOLD" || existing.availabilityStatus === "SOLD";
    const isCurrentlyRented = existing.status === "RENTED" || existing.availabilityStatus === "RENTED";

    if (isAdmin) {
      if (requestedStatus) {
        if (requestedStatus === "APPROVED" || requestedStatus === "PUBLISHED") {
          if (isCurrentlySold) {
            return NextResponse.json({ success: false, error: "Cannot approve or re-list a SOLD property as available." }, { status: 400 });
          }
          if (isCurrentlyRented) {
            return NextResponse.json({ success: false, error: "Cannot approve or re-list a currently RENTED property as available." }, { status: 400 });
          }
          updateData.status = requestedStatus;
          updateData.approvalStatus = "APPROVED";
          updateData.availabilityStatus = "AVAILABLE";
          updateData.isActive = true;
          updateData.rejectionReason = null;
        } else if (requestedStatus === "REJECTED") {
          updateData.status = requestedStatus;
          updateData.approvalStatus = "REJECTED";
          updateData.availabilityStatus = "INACTIVE";
          updateData.isActive = false;
        } else if (requestedStatus === "SOLD") {
          updateData.status = "SOLD";
          updateData.availabilityStatus = "SOLD";
          updateData.isActive = false;
        } else if (requestedStatus === "RENTED") {
          updateData.status = "RENTED";
          updateData.availabilityStatus = "RENTED";
          updateData.isActive = false;
        } else {
          updateData.status = requestedStatus;
        }
      }
      if (isFeatured !== undefined) updateData.isFeatured = isFeatured;
      if (rejectionReason !== undefined) updateData.rejectionReason = rejectionReason;
    } else {
      if (submitForReview) {
        updateData.status = "PENDING";
        updateData.approvalStatus = "PENDING_REVIEW";
        updateData.rejectionReason = null;
      }
    }

    // Handle images if provided
    if (imageUrl !== undefined || galleryImages !== undefined) {
      const primaryUrl = imageUrl || existing.images?.[0]?.url;
      const galleryList: string[] = Array.isArray(galleryImages) ? galleryImages : [];

      const imageCreateList: { url: string; altText: string; isPrimary: boolean; order: number }[] = [];
      if (primaryUrl) {
        imageCreateList.push({
          url: primaryUrl,
          altText: title || existing.title,
          isPrimary: true,
          order: 0,
        });
      }
      galleryList.forEach((gUrl: string, idx: number) => {
        if (gUrl && gUrl.trim() && gUrl !== primaryUrl) {
          imageCreateList.push({
            url: gUrl.trim(),
            altText: `${title || existing.title} - Image ${idx + 1}`,
            isPrimary: false,
            order: idx + 1,
          });
        }
      });

      if (imageCreateList.length > 0) {
        await prisma.propertyImage.deleteMany({ where: { propertyId: id } });
        await prisma.propertyImage.createMany({
          data: imageCreateList.map((img) => ({
            ...img,
            propertyId: id,
          })),
        });
      }
    }

    const updated = await prisma.property.update({
      where: { id },
      data: updateData,
      include: {
        images: { orderBy: { order: "asc" } },
      },
    });

    await invalidatePropertyCache(id);

    return NextResponse.json({ success: true, data: updated, property: updated });
  } catch (error) {
    console.error("[PATCH /api/properties/[id]]", error);
    return NextResponse.json(
      { success: false, error: "Failed to update property." },
      { status: 500 }
    );
  }
}

// DELETE /api/properties/[id] - delete (admin or property owner)
export async function DELETE(
  req: NextRequest,
  { params }: Props
) {
  try {
    const authResult = await requireAuth();
    if (authResult.response) {
      return authResult.response;
    }
    const { user } = authResult;

    const { id } = await params;
    const existing = await prisma.property.findUnique({
      where: { id },
    });

    if (!existing) {
      return NextResponse.json({ success: false, error: "Property not found." }, { status: 404 });
    }

    if (!canManageProperty(user, existing)) {
      return NextResponse.json({ success: false, error: "Forbidden. You cannot delete this property." }, { status: 403 });
    }

    await prisma.property.delete({ where: { id } });
    await invalidatePropertyCache(id);
    return NextResponse.json({ success: true, message: "Property deleted." });
  } catch (error) {
    console.error("[DELETE /api/properties/[id]]", error);
    return NextResponse.json(
      { success: false, error: "Failed to delete property." },
      { status: 500 }
    );
  }
}

