import { dayKeyOfDateColumn } from "@/lib/datetime";
import { Button } from "@/components/ui/button";
import { TGetPackageSearchItems } from "@/db/data/dto/package";
import { formatPrice } from "@/lib/utils";
import { Baby, CheckCircle2, User } from "lucide-react";
import Image from "next/image";
import React from "react";
import QuickPackageForm from "./package-form";
import { TSchedulesData } from "@/Types/Schedule/ScheduleSelect";
import Link from "next/link";
type TPackageSelectCard = {
  item: TGetPackageSearchItems[number];
  schedules: TSchedulesData;
};

export default function PackageCardViewer({
  item,
  schedules,
}: TPackageSelectCard) {
  /**
   * A search result is ONE sailing, not a date, so the link carries its id.
   * With `?selectedDate=` alone the package page resolved the date to its
   * earliest sailing, and a customer who clicked the 17:30 result landed on
   * the 09:00 one.
   */
  const packageHref = `/package/${item.slug}?selectedDate=${encodeURIComponent(
    dayKeyOfDateColumn(schedules.day),
  )}&scheduleId=${encodeURIComponent(schedules.id)}`;

  return (
    <div className="my-1 relative">
      <div className="flex relative flex-col md:flex-row gap-2 md:gap-4 md:px-4 md:py-4  py-2 px-2 rounded-[25px] bg-white hover:bg-muted-foreground/5 border-muted-foreground/40   shadow-md">
        <Link
          href={packageHref}
          className=""
        >
          <Image
            className="lg:max-w-[326px] md:max-w-[270px]  rounded-2xl aspect-video object-cover"
            src={item?.packageImage[0]?.image?.url ?? "/assets/world-map.png"}
            alt={item?.packageImage[0]?.image?.alt ?? "/assets/world-map.png"}
            width={720}
            height={420}
          />
        </Link>
        <div className="w-full flex flex-col justify-between pb-2">
          <div className="flex items-center justify-between">
            <h1 className="text-lg line-clamp-1 md:text-xl font-medium">
              {item.title}
            </h1>
            <Link
              href={packageHref}
              className="hidden md:flex bg-none hover:bg-none md:pr-6 text-sm hover:underline"
            >
              View package
            </Link>
          </div>
          <div className="grid w-full  grid-cols-2 place-content-between place-items-stretch gap-y-4 mt-2    ">
            {item.amenities.description.slice(0, 4).map((item, i) => {
              return (
                <div
                  key={`${item}-${i}-amenities-description`}
                  className="flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0  stroke-red-500" />
                  <p
                    key={`${item}-${i}`}
                    className="line-clamp-1 xxs:text-sm md:text-base text-xs   "
                  >
                    <span>{item}</span>
                  </p>
                </div>
              );
            })}
          </div>
          <div className="mt-2">
            <div className="flex md:flex-row gap-2 flex-col pr-0 md:pr-6 items-center justify-between">
              <Button className="flex w-full md:w-auto pointer-events-none hover:bg-primary/20 md:bg-primary/20 bg-transparent rounded-md px-3 py-3">
                <p className="text-primary  gap-2 flex items-center font-semibold text-sm  justify-center ">
                  <span className="flex gap-1  pr-2 items-center">
                    {<User size={16} className="stroke-[2.5]" />} ₹
                    {formatPrice(item.adultPrice)}/-
                  </span>
                  <span className="flex gap-1 items-center">
                    {<Baby size={16} className="stroke-[2.5]" />} ₹
                    {formatPrice(item.adultPrice)}/-
                  </span>
                </p>
              </Button>
              {/*
               * Same gate the package page applies. Without it an enquiry-only
               * package still offers a working booking form here, and the
               * server rejects only after the customer has filled it in.
               */}
              {item.bookingRule.isBookableOnline ? (
                <QuickPackageForm item={item} schedules={schedules} />
              ) : (
                <Link
                  href={`/package/${item.slug}`}
                  className="flex w-full md:w-auto items-center justify-center rounded-md px-3 py-3 text-sm font-semibold hover:underline"
                >
                  Enquire now
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
