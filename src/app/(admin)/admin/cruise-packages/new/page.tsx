import HeaderTitleDescription from "@/components/admin/elements/headerTitleDescription";
import CreatePackageForm from "@/components/admin/cruise-package/CreatePackageForm";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ChevronLeft } from "lucide-react";

export default function NewCruisePackagePage() {
  return (
    <main>
      <div>
        <HeaderTitleDescription
          title="New package"
          description="Add a cruise package. It can depart at any time of day, and it is created hidden so you can add images and amenities before anyone sees it."
        />
      </div>
      <div className="px-4">
        <Link
          href="/admin/cruise-packages"
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          <ChevronLeft className="mr-1 size-4" />
          All packages
        </Link>
      </div>
      <div className="mt-4 px-4 pb-10">
        <CreatePackageForm />
      </div>
    </main>
  );
}
