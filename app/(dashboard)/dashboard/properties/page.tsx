export const dynamic = "force-dynamic";
// ================================================================
// PAGE NAME  : Manager Dashboard — Property Management
// ROUTE      : /dashboard/properties
// DESCRIPTION: Full property management table matching Admin layout —
//              filter by status (All Listings, Pending Review, Approved Live,
//              Rented, Sold, Rejected), view public listing, edit property
//              Kiro-Maal Real Estate Master Design System
// ROLE       : USER / Manager
// ================================================================
import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import Link from "next/link";
import Image from "next/image";
import {
  Building2,
  CheckCircle2,
  XCircle,
  Clock,
  Eye,
  Sparkles,
  Pencil,
  AlertTriangle,
} from "lucide-react";
import { formatPrice, getPropertyTypeLabel } from "@/lib/utils";
import { syncRentalLifecycle } from "@/lib/transactions";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "My Properties – Manager Dashboard | Kiro-Maal Real Estate",
  robots: { index: false, follow: false },
};

type Status = "APPROVED" | "PENDING" | "REJECTED" | "SOLD" | "RENTED" | undefined;

export default async function ManagerPropertiesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await syncRentalLifecycle();

  const params = await searchParams;
  const statusFilter = params.status as Status;
  const currentPage = Math.max(1, Number(params.page) || 1);
  const pageSize = 20;

  const managerId = session.user.id;

  const whereClause: any = { managerId };
  if (statusFilter === "APPROVED") {
    whereClause.status = { in: ["APPROVED", "PUBLISHED"] };
  } else if (statusFilter === "RENTED") {
    whereClause.OR = [{ status: "RENTED" }, { availabilityStatus: "RENTED" }];
  } else if (statusFilter === "SOLD") {
    whereClause.OR = [{ status: "SOLD" }, { availabilityStatus: "SOLD" }];
  } else if (statusFilter) {
    whereClause.status = statusFilter;
  }

  const [
    properties,
    totalFiltered,
    statusGroupCounts,
  ] = await Promise.all([
    prisma.property.findMany({
      where: whereClause,
      include: {
        images: { take: 1, orderBy: { order: "asc" } },
        manager: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: "desc" },
      take: pageSize,
      skip: (currentPage - 1) * pageSize,
    }),
    prisma.property.count({ where: whereClause }),
    prisma.property.groupBy({
      by: ["status", "availabilityStatus"],
      where: { managerId },
      _count: { id: true },
    }),
  ]);

  const allCount = statusGroupCounts.reduce((acc, curr) => acc + curr._count.id, 0);
  const pendingCount = statusGroupCounts.filter((c) => c.status === "PENDING").reduce((acc, curr) => acc + curr._count.id, 0);
  const approvedCount = statusGroupCounts.filter((c) => c.status === "APPROVED" || c.status === "PUBLISHED").reduce((acc, curr) => acc + curr._count.id, 0);
  const rentedCount = statusGroupCounts.filter((c) => c.status === "RENTED" || c.availabilityStatus === "RENTED").reduce((acc, curr) => acc + curr._count.id, 0);
  const soldCount = statusGroupCounts.filter((c) => c.status === "SOLD" || c.availabilityStatus === "SOLD").reduce((acc, curr) => acc + curr._count.id, 0);
  const rejectedCount = statusGroupCounts.filter((c) => c.status === "REJECTED").reduce((acc, curr) => acc + curr._count.id, 0);

  const totalPages = Math.ceil(totalFiltered / pageSize) || 1;

  const statusTabs = [
    { label: "All Listings", value: "", count: allCount },
    { label: "Pending Review", value: "PENDING", count: pendingCount },
    { label: "Approved Live", value: "APPROVED", count: approvedCount },
    { label: "Rented", value: "RENTED", count: rentedCount },
    { label: "Sold", value: "SOLD", count: soldCount },
    { label: "Rejected", value: "REJECTED", count: rejectedCount },
  ];

  return (
    <div className="space-y-6 w-full min-w-0">
      {/* Header Banner matching Admin */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FCFBF7] border border-[#C89B3C]/30 text-[#A97918] text-xs font-semibold uppercase tracking-wider mb-2 shadow-xs">
            <Sparkles className="w-3.5 h-3.5 text-[#C89B3C]" /> Catalog Governance
          </div>
          <h1 className="font-serif text-2xl sm:text-3xl font-bold text-[#07111F] flex items-center gap-2.5">
            <Building2 className="h-7 w-7 text-[#C89B3C]" /> Property Portfolio Management
          </h1>
          <p className="text-[#6B7280] text-sm mt-1">
            Review, oversee, and manage all your real estate listings across Somalia
          </p>
        </div>

        <Link
          href="/dashboard/properties/add"
          className="inline-flex items-center gap-2 bg-gradient-to-r from-[#C89B3C] via-[#D9B45B] to-[#C89B3C] text-[#07111F] px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-sm hover:brightness-105 self-start sm:self-auto cursor-pointer"
        >
          <Building2 className="h-4 w-4" /> Add New Property
        </Link>
      </div>

      {/* Status tabs matching Admin */}
      <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
        {statusTabs.map((tab) => {
          const isActive = (statusFilter ?? "") === tab.value;
          return (
            <Link
              key={tab.label}
              href={tab.value ? `/dashboard/properties?status=${tab.value}` : "/dashboard/properties"}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider whitespace-nowrap transition-all shadow-xs ${
                isActive
                  ? "bg-gradient-to-r from-[#C89B3C] via-[#D9B45B] to-[#C89B3C] text-[#07111F]"
                  : "bg-[#FCFBF7] border border-[#E8E1D4] text-[#6B7280] hover:text-[#07111F] hover:border-[#C89B3C]/50"
              }`}
            >
              {tab.label}
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                  isActive ? "bg-[#07111F] text-[#D9B45B]" : "bg-[#F7F3EA] text-[#6B7280]"
                }`}
              >
                {tab.count}
              </span>
            </Link>
          );
        })}
      </div>

      {/* Table Card matching Admin */}
      <div className="w-full max-w-full bg-[#FCFBF7] rounded-2xl shadow-sm border border-[#E8E1D4] overflow-hidden">
        {/* Desktop Table View */}
        <div className="hidden md:block w-full max-w-full overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-[#F7F3EA] border-b border-[#E8E1D4]">
              <tr>
                <th className="text-left px-3.5 py-3 font-bold uppercase tracking-wider text-[11px] text-[#07111F]">Property</th>
                <th className="text-left px-2.5 py-3 font-bold uppercase tracking-wider text-[11px] text-[#07111F]">Type & Listing</th>
                <th className="text-left px-2.5 py-3 font-bold uppercase tracking-wider text-[11px] text-[#07111F]">Manager</th>
                <th className="text-left px-2.5 py-3 font-bold uppercase tracking-wider text-[11px] text-[#07111F]">Price</th>
                <th className="text-left px-2.5 py-3 font-bold uppercase tracking-wider text-[11px] text-[#07111F]">Approval</th>
                <th className="text-left px-2.5 py-3 font-bold uppercase tracking-wider text-[11px] text-[#07111F]">Availability</th>
                <th className="text-left px-2.5 py-3 font-bold uppercase tracking-wider text-[11px] text-[#07111F]">Listed Date</th>
                <th className="text-right px-3.5 py-3 font-bold uppercase tracking-wider text-[11px] text-[#07111F]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E8E1D4]">
              {properties.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center py-16 text-[#9CA3AF]">
                    <Building2 className="h-10 w-10 mx-auto mb-2 text-[#C89B3C]/40" />
                    No property records match the selected filter.
                  </td>
                </tr>
              ) : (
                properties.map((p) => {
                  const img = p.images[0]?.url;
                  const isSold = p.status === "SOLD" || p.availabilityStatus === "SOLD";
                  const isRented = p.status === "RENTED" || p.availabilityStatus === "RENTED";
                  return (
                    <tr key={p.id} className="hover:bg-[#F7F3EA]/50 transition-colors">
                      {/* Property */}
                      <td className="px-3.5 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <div className="relative w-10 h-10 rounded-lg overflow-hidden bg-[#F7F3EA] border border-[#E8E1D4] shrink-0">
                            {img ? (
                              <Image src={img} alt={p.title} fill sizes="48px" className="object-cover" />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center">
                                <Building2 className="h-5 w-5 text-[#9CA3AF]" />
                              </div>
                            )}
                          </div>
                          <div>
                            <Link
                              href={`/properties/${p.id}`}
                              className="font-semibold text-[#07111F] text-xs hover:text-[#C89B3C] max-w-[170px] truncate block"
                              title={p.title}
                            >
                              {p.title}
                            </Link>
                            <p className="text-[11px] text-[#6B7280] truncate max-w-[170px]">
                              {p.city}
                              {p.type !== "LAND" && p.bedrooms > 0 ? ` · ${p.bedrooms} bed${p.bedrooms > 1 ? "s" : ""}` : ""}
                              {(p.type === "LAND" || p.bedrooms === 0) && p.area ? ` · ${p.area} m²` : ""}
                            </p>
                          </div>
                        </div>
                      </td>

                      {/* Type & Listing */}
                      <td className="px-4 py-3.5">
                        <p className="text-[11px] text-[#A97918] uppercase tracking-wide font-bold">
                          {getPropertyTypeLabel(p.type)}
                        </p>
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[10px] font-extrabold ${
                            p.listingType === "FOR_RENT"
                              ? "bg-gradient-to-r from-[#D9A336] via-[#E8B849] to-[#C99126] text-[#07111F] border border-[#E8B849]/70 shadow-xs"
                              : "bg-[#07111F] text-[#D9B45B] border border-[#C89B3C]/40"
                          }`}
                        >
                          {p.listingType === "FOR_RENT" ? "FOR RENT" : "FOR SALE"}
                        </span>
                      </td>

                      {/* Manager */}
                      <td className="px-2.5 py-2.5 text-xs whitespace-nowrap">
                        <p className="font-medium text-[#07111F] text-xs truncate max-w-[110px]">{p.manager?.name || session.user.name || "Assigned Manager"}
                        </p>
                        <p className="text-[10px] text-[#6B7280] truncate max-w-[110px]">{p.manager?.email || session.user.email || ""}
                        </p>
                      </td>

                      {/* Price */}
                      <td className="px-2.5 py-2.5 font-bold text-[#07111F] text-xs sm:text-sm whitespace-nowrap">
                        {formatPrice(p.price)}
                        {p.listingType === "FOR_RENT" && (
                          <span className="text-[10px] font-normal text-[#6B7280]">
                            /{p.rentPeriod?.toLowerCase() || "monthly"}
                          </span>
                        )}
                      </td>

                      {/* Approval */}
                      <td className="px-2.5 py-2.5 whitespace-nowrap">
                        {isRented ? (
                          <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-stone-100 text-stone-700 border border-stone-300">
                            RENTED
                          </span>
                        ) : isSold ? (
                          <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-stone-100 text-stone-700 border border-stone-300">
                            SOLD
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                              p.status === "APPROVED" || p.status === "PUBLISHED"
                                ? "bg-[#07111F] text-[#D9B45B] border border-[#C89B3C]/30"
                                : p.status === "PENDING"
                                ? "bg-amber-50 text-amber-700 border border-amber-200"
                                : p.status === "REJECTED"
                                ? "bg-red-50 text-red-700 border border-red-200"
                                : "bg-stone-100 text-stone-700 border border-stone-300"
                            }`}
                          >
                            {(p.status === "APPROVED" || p.status === "PUBLISHED") && (
                              <CheckCircle2 className="h-3 w-3 text-[#D9B45B]" />
                            )}
                            {p.status === "PENDING" && <Clock className="h-3 w-3" />}
                            {p.status === "REJECTED" && <XCircle className="h-3 w-3" />}
                            {p.status === "PENDING" ? "PENDING REVIEW" : p.status}
                          </span>
                        )}
                      </td>

                      {/* Availability */}
                      <td className="px-2.5 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                            isSold
                              ? "bg-slate-900 text-slate-100 border border-slate-700"
                              : isRented
                              ? "bg-indigo-900 text-indigo-100 border border-indigo-700"
                              : p.availabilityStatus === "BOOKING_PENDING"
                              ? "bg-amber-100 text-amber-800 border border-amber-300"
                              : p.status === "APPROVED" || p.status === "PUBLISHED"
                              ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                              : "bg-stone-100 text-stone-700 border border-stone-300"
                          }`}
                        >
                          {isSold ? "SOLD" : isRented ? "RENTED" : p.availabilityStatus || "AVAILABLE"}
                        </span>
                      </td>

                      {/* Listed Date */}
                      <td suppressHydrationWarning className="px-2.5 py-2.5 text-[#6B7280] text-[11px] whitespace-nowrap">
                        {new Date(p.createdAt).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </td>

                      {/* Actions */}
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <Link
                            href={`/properties/${p.id}`}
                            className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-xs font-semibold text-[#6B7280] hover:text-[#07111F] bg-[#FCFBF7] border border-[#E8E1D4] hover:bg-[#F7F3EA]"
                            title="View Public Listing"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Link>
                          <Link
                            href={`/dashboard/properties/${p.id}/edit`}
                            className="inline-flex items-center justify-center h-7 px-2 rounded-lg text-[11px] font-bold text-[#07111F] bg-[#FCFBF7] border border-[#C89B3C]/40 hover:bg-[#F7F3EA] hover:border-[#C89B3C] shadow-2xs gap-1"
                            title="Edit Property"
                          >
                            <Pencil className="h-3 w-3 text-[#C89B3C]" /> Edit
                          </Link>

                          {p.listingType === "FOR_RENT" ? (
                            <Link
                              href="/dashboard/bookings?tab=rentals"
                              className="inline-flex items-center justify-center h-7 px-2 rounded-lg text-[11px] font-bold text-[#07111F] bg-[#F7F3EA] border border-[#E8E1D4] hover:border-[#C89B3C] shadow-2xs"
                              title="Manage Rentals"
                            >
                              Rentals
                            </Link>
                          ) : (
                            <Link
                              href="/dashboard/transactions"
                              className="inline-flex items-center justify-center h-7 px-2 rounded-lg text-[11px] font-bold text-[#07111F] bg-[#F7F3EA] border border-[#E8E1D4] hover:border-[#C89B3C] shadow-2xs"
                              title="View Deals & Transactions"
                            >
                              Deals
                            </Link>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile View */}
        <div className="block md:hidden divide-y divide-[#E8E1D4]">
          {properties.length === 0 ? (
            <div className="p-8 text-center text-[#9CA3AF]">
              <Building2 className="h-10 w-10 mx-auto mb-2 text-[#C89B3C]/40" />
              No property records match the selected filter.
            </div>
          ) : (
            properties.map((p) => {
              const img = p.images[0]?.url;
              const isSold = p.status === "SOLD" || p.availabilityStatus === "SOLD";
              const isRented = p.status === "RENTED" || p.availabilityStatus === "RENTED";
              return (
                <div key={p.id} className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-block px-2 py-0.5 rounded text-[10px] font-extrabold ${
                        p.listingType === "FOR_RENT"
                          ? "bg-gradient-to-r from-[#D9A336] via-[#E8B849] to-[#C99126] text-[#07111F] border border-[#E8B849]/70 shadow-xs"
                          : "bg-[#07111F] text-[#D9B45B] border border-[#C89B3C]/40"
                      }`}
                    >
                      {p.listingType === "FOR_RENT" ? "FOR RENT" : "FOR SALE"}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        p.status === "APPROVED" || p.status === "PUBLISHED"
                          ? "bg-[#07111F] text-[#D9B45B] border border-[#C89B3C]/30"
                          : p.status === "PENDING"
                          ? "bg-amber-50 text-amber-700 border border-amber-200"
                          : p.status === "REJECTED"
                          ? "bg-red-50 text-red-700 border border-red-200"
                          : "bg-stone-100 text-stone-700 border border-stone-300"
                      }`}
                    >
                      {(p.status === "APPROVED" || p.status === "PUBLISHED") && (
                        <CheckCircle2 className="h-3 w-3 text-[#D9B45B]" />
                      )}
                      {p.status === "PENDING" && <Clock className="h-3 w-3" />}
                      {p.status === "REJECTED" && <XCircle className="h-3 w-3" />}
                      {p.status === "PENDING" ? "PENDING REVIEW" : p.status}
                    </span>
                  </div>

                  {/* Thumbnail & Title */}
                  <div className="flex items-center gap-3">
                    <div className="relative w-14 h-14 rounded-xl overflow-hidden bg-[#F7F3EA] border border-[#E8E1D4] shrink-0">
                      {img ? (
                        <Image src={img} alt={p.title} fill sizes="56px" className="object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Building2 className="h-6 w-6 text-[#9CA3AF]" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/properties/${p.id}`}
                        className="font-bold text-sm text-[#07111F] hover:text-[#C89B3C] truncate block"
                      >
                        {p.title}
                      </Link>
                      <p className="text-[11px] text-[#6B7280] truncate max-w-[170px]">
                        {p.city}
                        {p.type !== "LAND" && p.bedrooms > 0 ? ` · ${p.bedrooms} bed${p.bedrooms > 1 ? "s" : ""}` : ""}
                        {(p.type === "LAND" || p.bedrooms === 0) && p.area ? ` · ${p.area} m²` : ""}
                      </p>
                      <p className="font-serif font-black text-sm text-[#07111F] mt-0.5">
                        {formatPrice(p.price)}
                        {p.listingType === "FOR_RENT" && (
                          <span className="text-[10px] font-normal text-[#6B7280]">
                            /{p.rentPeriod?.toLowerCase() || "monthly"}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Availability & Actions */}
                  <div className="flex items-center justify-between pt-1">
                    <span
                      className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                        isSold
                          ? "bg-slate-900 text-slate-100 border border-slate-700"
                          : isRented
                          ? "bg-indigo-900 text-indigo-100 border border-indigo-700"
                          : p.availabilityStatus === "BOOKING_PENDING"
                          ? "bg-amber-100 text-amber-800 border border-amber-300"
                          : p.status === "APPROVED" || p.status === "PUBLISHED"
                          ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                          : "bg-stone-100 text-stone-700 border border-stone-300"
                      }`}
                    >
                      {isSold ? "SOLD" : isRented ? "RENTED" : p.availabilityStatus || "AVAILABLE"}
                    </span>

                    <div className="flex items-center gap-1.5">
                      <Link
                        href={`/properties/${p.id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold text-[#6B7280] hover:text-[#07111F] bg-[#FCFBF7] border border-[#E8E1D4]"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </Link>
                      <Link
                        href={`/dashboard/properties/${p.id}/edit`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold text-[#07111F] bg-[#FCFBF7] border border-[#C89B3C]/40 shadow-2xs"
                      >
                        <Pencil className="h-3.5 w-3.5 text-[#C89B3C]" /> Edit
                      </Link>
                      {p.listingType === "FOR_RENT" ? (
                        <Link
                          href="/dashboard/bookings?tab=rentals"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold text-[#07111F] bg-[#F7F3EA] border border-[#E8E1D4]"
                        >
                          Rentals
                        </Link>
                      ) : (
                        <Link
                          href="/dashboard/transactions"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold text-[#07111F] bg-[#F7F3EA] border border-[#E8E1D4]"
                        >
                          Deals
                        </Link>
                      )}
                    </div>
                  </div>

                  {/* Rejection Note */}
                  {p.status === "REJECTED" && p.rejectionReason && (
                    <div className="bg-red-50 border border-red-200 p-2.5 rounded-xl text-xs text-red-700 space-y-1">
                      <div className="flex items-center gap-1.5 font-bold text-red-800">
                        <AlertTriangle className="h-3.5 w-3.5 text-red-600" /> Admin Rejection Reason:
                      </div>
                      <p>&ldquo;{p.rejectionReason}&rdquo;</p>
                      <Link
                        href={`/dashboard/properties/${p.id}/edit`}
                        className="inline-block mt-1 text-xs font-bold text-red-900 underline"
                      >
                        Edit &amp; Resubmit Listing
                      </Link>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-[#FCFBF7] border border-[#E8E1D4] px-5 py-3.5 rounded-2xl shadow-xs">
          <p className="text-xs font-medium text-[#6B7280]">
            Showing page <span className="font-bold text-[#07111F]">{currentPage}</span> of{" "}
            <span className="font-bold text-[#07111F]">{totalPages}</span> ({totalFiltered} total listings)
          </p>
          <div className="flex items-center gap-2">
            {currentPage > 1 ? (
              <Link
                href={`/dashboard/properties?${new URLSearchParams({
                  ...(statusFilter ? { status: statusFilter } : {}),
                  page: String(currentPage - 1),
                }).toString()}`}
                className="px-3.5 py-1.5 rounded-xl border border-[#E8E1D4] bg-[#FCFBF7] hover:bg-[#F7F3EA] text-xs font-bold text-[#07111F] transition-colors"
              >
                Previous
              </Link>
            ) : (
              <span className="px-3.5 py-1.5 rounded-xl border border-[#E8E1D4] bg-[#F7F3EA] text-xs font-bold text-[#9CA3AF] cursor-not-allowed">
                Previous
              </span>
            )}
            {currentPage < totalPages ? (
              <Link
                href={`/dashboard/properties?${new URLSearchParams({
                  ...(statusFilter ? { status: statusFilter } : {}),
                  page: String(currentPage + 1),
                }).toString()}`}
                className="px-3.5 py-1.5 rounded-xl border border-[#E8E1D4] bg-[#FCFBF7] hover:bg-[#F7F3EA] text-xs font-bold text-[#07111F] transition-colors"
              >
                Next
              </Link>
            ) : (
              <span className="px-3.5 py-1.5 rounded-xl border border-[#E8E1D4] bg-[#F7F3EA] text-xs font-bold text-[#9CA3AF] cursor-not-allowed">
                Next
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
