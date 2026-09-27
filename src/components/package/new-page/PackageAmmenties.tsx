import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { TGetPackageById } from "@/db/data/dto/package";
import { TPackageBookingRule } from "@/lib/config/bookingConfig.types";
import { type IstDayKey } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { isPackageStatusExclusive } from "@/lib/validators/Package";
import { CheckCircle2 } from "lucide-react";
import { MDXRemote } from "next-mdx-remote/rsc";
import Image from "next/image";
import ExclusivePackageEnquiryCard from "./ExclusivePackageEnquiryCard";
import PackageFormN from "./PackageForm";

export default function PackageAmmenties({
  data,
  defaultDate,
  defaultScheduleId,
  isOnlineBookable,
  bookingRule,
}: {
  data: TGetPackageById;
  /** Threaded through to the nested booking form in the dialog. */
  bookingRule: TPackageBookingRule;
  /**
   * Same `?selectedDate=` the sidebar form gets. This dialog renders a second
   * PackageForm against the same shared store, so leaving it unseeded meant its
   * calendar showed the URL's date while its form held today.
   */
  defaultDate?: IstDayKey;
  /** `?scheduleId=`, threaded alongside `defaultDate`. */
  defaultScheduleId?: string;
  /**
   * Decided once on the page — `isBookableOnline` and not a private-sailing
   * package — so this dialog and the sidebar cannot disagree about whether
   * the online form is offered.
   */
  isOnlineBookable: boolean;
}) {
  return (
    <div>
      <div className="rounded-2xl px-4 pt-16 pb-8 ">
        <div className="max-w-4xl mx-auto w-full">
          <h4 className="text-2xl font-bold ">Amenities</h4>
          <p className="text-sm text-muted-foreground">
            Enjoy a variety of thoughtfully curated services and features,
            including dining, entertainment, and leisure activities, all
            designed to make your experience comfortable and memorable. Each
            package offers unique amenities to suit your preferences.
          </p>
          <div className="grid md:grid-cols-2 place-content-center gap-y-4 mt-3   ">
            {data.amenities.description.map((item, i) => {
              return (
                <p key={`${item}-${i}`} className="flex items-center gap-2  ">
                  <CheckCircle2 className="w-5 h-5  stroke-red-500" />
                  <span>{item}</span>
                </p>
              );
            })}
          </div>
        </div>
      </div>
      <div className="mt-4">
        <div className="flex mx-auto bg-white rounded-2xl overflow-hidden justify-between">
          <Card className="border-none bg-white sm:basis-[70%]">
            <CardHeader className=" max-sm:pb-0">
              <CardTitle> Reserve Your Spot Today!</CardTitle>
              <CardDescription className="max-w-2xl w-full ">
                Embark on a unique and entertaining
                <span className="font-medium text-black"> {data.title} </span>
                that combines scenic views, great food, and live performances,
                all while sailing through the tranquil Arabian Sea.
              </CardDescription>
            </CardHeader>
            <CardContent className="">
              <Dialog>
                <DialogTrigger className={cn(buttonVariants(), "mt-2")}>
                  Book your Seats Now
                </DialogTrigger>
                <DialogContent className="w-full mr-8 max-w-[380px] sm:max-w-[550px] ">
                  {!isOnlineBookable ? (
                    <ExclusivePackageEnquiryCard type="modal" />
                  ) : (
                    <PackageFormN
                      adultPrice={data.adultPrice}
                      childPrice={data.childPrice}
                      packageId={data.id}
                      packageCategory={data.packageCategory}
                      defaultDate={defaultDate}
                      defaultScheduleId={defaultScheduleId}
                      type="modal"
                      bookingRule={bookingRule}
                    />
                  )}
                </DialogContent>
              </Dialog>
            </CardContent>
          </Card>
          <div className="sm:basis-[30%] flex">
            <Image
              src={data?.packageImage[0]?.image?.url ?? "/assets/world-map.png"}
              alt={data?.packageImage[0]?.image?.alt ?? "packageImage"}
              width={1920}
              height={1080}
              className="max-md:hidden  2md:hidden aspect-video lg:block object-cover max-w-sm w-full"
            />
          </div>
        </div>
      </div>
      <div className="mt-6 prose max-w-full w-full">
        <MDXRemote source={data.description} />
      </div>
    </div>
  );
}
