import HeaderTitleDescription from "@/components/admin/elements/headerTitleDescription";
import Bounded from "@/components/elements/Bounded";
import ExclusivePackage from "@/components/home/ExclusivePackage";
import Services from "@/components/home/Services";
import ExclusivePackageEnquiryCard from "@/components/package/new-page/ExclusivePackageEnquiryCard";
import PackageAmmenties from "@/components/package/new-page/PackageAmmenties";
import PackageForm from "@/components/package/new-page/PackageForm";
import PackageImage from "@/components/package/new-page/PackageImage";
import TermsAndConditionsCard from "@/components/packages/TermsAndConditionsCard";
import { CONSTANTS } from "@/constants/data/assets";
import { db } from "@/db";

import { getPackageById, notEnquiryOnlyCustom } from "@/db/data/dto/package";
import { constructMetadata } from "@/lib/helpers/constructMetadata";
import { parseIstDayKey } from "@/lib/datetime";
import { cn, flattenObject } from "@/lib/utils";
import {
  isPackageStatusExclusive,
  isPrivateSailingPackage,
} from "@/lib/validators/Package";
import { cuidRegex } from "@/lib/helpers/regex";
import { Baby, Clock, User } from "lucide-react";
import { Metadata } from "next";
import { notFound } from "next/navigation";
import Image from "next/image";
import PackageHeader from "./package-header";
import PackageCarousalWrapper from "@/components/packages/PackageCarousalWrapper";

interface IPackagePage {
  params: {
    slug: string;
  };
  searchParams?: {
    selectedDate?: string;
    /**
     * Which of `selectedDate`'s sailings the link meant — search results are
     * individual sailings, and a day can hold several of one package.
     */
    scheduleId?: string;
  };
}
export const maxDuration = 25;
export async function generateMetadata({
  params: { slug },
}: IPackagePage): Promise<Metadata> {
  const packageMetadata = await db.package.findUnique({
    where: {
      slug,
    },
    select: {
      title: true,
      packageImage: {
        where: {
          ImageUse: "PROD_THUMBNAIL",
        },
        select: {
          image: {
            select: {
              url: true,
            },
          },
        },
      },
      PackageSeo: {
        select: {
          seo: true,
        },
      },
    },
  });
  if (!packageMetadata) {
    return constructMetadata({
      MetaHeadtitle: {
        default: "Packages",
        template: "| Minar Cruise",
      },
    });
  }
  const seo = packageMetadata.PackageSeo[0].seo;
  // console.log(seo.structuredData?.geo)
  const data = JSON.parse(JSON.stringify(seo.structuredData));
  let flatted: any;
  try {
    flatted = flattenObject(data);
  } catch (error) {
    flatted = {};
  }
  function Ogimage() {
    if (packageMetadata?.packageImage[0]?.image?.url) {
      return packageMetadata?.packageImage[0]?.image?.url;
    }
    if (seo.ogImage) {
      return seo.ogImage;
    }
    return CONSTANTS.DEFAULT.IMAGE_URL;
  }
  return constructMetadata({
    MetaHeadtitle: seo.title,
    description: seo.description,
    keywords: seo.keywords,
    alternates: {
      canonical: seo.canonicalUrl,
    },
    Ogimage: Ogimage(),
    robots: seo.metaRobots,
    other: flatted,
  });
}

export async function generateStaticParams() {
  const packageSlug = await db.package.findMany({
    where: {
      ...notEnquiryOnlyCustom,
      isVisible: true,
    },
    select: {
      slug: true,
    },
  });

  return packageSlug.map((item) => ({
    slug: item.slug,
  }));
}
export default async function PackagePage({
  params: { slug },
  searchParams,
}: IPackagePage) {
  // `parseSafeFormatYYYYMMDDToNumber` only checked the SHAPE — three
  // dash-separated numbers — so "2026-02-30" reached the booking form as a real
  // default. `parseIstDayKey` rejects dates that do not exist, and returns the
  // branded type the store and form now require.
  const parsedDate = parseIstDayKey(searchParams?.selectedDate);

  // Shape-checked only, and only meaningful with a date: whether the id is
  // really a sailing of this package on that day is decided client-side by
  // `pickSelectedSailing` (which falls back to the day's first sailing) and,
  // at payment, by `resolveSailingForBooking`. A malformed value is dropped
  // rather than 404ing a page a customer followed a link to.
  const parsedScheduleId =
    parsedDate && cuidRegex.test(searchParams?.scheduleId ?? "")
      ? searchParams?.scheduleId
      : undefined;

  const data = await getPackageById({ slug });

  // A hidden package must not be reachable by its URL either, or "hide" would
  // only drop it from the listings while the page stayed live and linkable.
  if (data && !data.isVisible) notFound();

  if (!data)
    return (
      <Bounded>
        <HeaderTitleDescription
          title="Package not found!"
          description="We couldn't find the package you are looking for"
        />
      </Bounded>
    );
  /**
   * The flag alone is not enough. An EXCLUSIVE package with
   * `isBookableOnline = true` (an admin toggle away) rendered the online form,
   * but `getSchedulesByPackageIdAndDate` refuses every private-sailing package
   * — so the calendar sat under "Loading Schedules…" forever, and payment
   * (`findPackageByIdExcludingCustomAndExclusive`) would have refused it too.
   * A whole-boat charter is arranged by enquiry whatever the flag says, so the
   * public side asks the same `isPrivateSailingPackage` question the server
   * does and shows the enquiry card instead.
   */
  const isOnlineBookable =
    data.bookingRule.isBookableOnline &&
    !isPrivateSailingPackage({
      packageCategory: data.packageCategory,
      isBookableOnline: data.bookingRule.isBookableOnline,
    });

  return (
    <Bounded className="md:px-1 ">
      <div className="">
        <PackageHeader
          data={data}
          initialDate={parsedDate ?? undefined}
          initialScheduleId={parsedScheduleId}
        />

        <div className="grid md:gap-3  2md:grid-cols-3   ">
          <div className="2md:col-span-2 2md:row-start-1 2md:col-start-1">
            <PackageImage data={data} />
          </div>
          <div
            className={cn(
              "2md:row-span-2 2md:col-start-3 2md:row-start-1 2md:sticky 2md:-top-96 2md:self-start bg-white  rounded-lg ",
              {
                "2md-top-[500px]": isPackageStatusExclusive(
                  data.packageCategory,
                ),
              },
            )}
          >
            {/*
             * Driven by the package's own "Bookable online" setting rather than
             * its category, so an operator can put any cruise on enquiry-only.
             * The column defaults to true, so EXCLUSIVE/CUSTOM only match the
             * old `isPackageStatusExclusive` behaviour because the seed sets it
             * false for them explicitly — see prisma/data/dbPackage.ts.
             *
             * `isOnlineBookable` is that setting AND "not a private-sailing
             * package" — see its definition above.
             */}
            {isOnlineBookable ? (
              <PackageForm
                defaultDate={parsedDate ?? undefined}
                defaultScheduleId={parsedScheduleId}
                adultPrice={data.adultPrice}
                childPrice={data.childPrice}
                packageId={data.id}
                packageCategory={data.packageCategory}
                bookingRule={data.bookingRule}
              />
            ) : (
              <ExclusivePackageEnquiryCard />
            )}
          </div>

          <div className="2md:col-span-2 2md:row-start-2 2md:col-start-1">
            <PackageAmmenties
              data={data}
              defaultDate={parsedDate ?? undefined}
              defaultScheduleId={parsedScheduleId}
              isOnlineBookable={isOnlineBookable}
              bookingRule={data.bookingRule}
            />
          </div>
        </div>
        {isPackageStatusExclusive(data.packageCategory) && (
          <div>
            <Services />
            <ExclusivePackage />
          </div>
        )}

        <PackageCarousalWrapper />
        <TermsAndConditionsCard />
      </div>
    </Bounded>
  );
}
