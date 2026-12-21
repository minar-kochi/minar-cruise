import CreatePackageForm from "@/components/admin/cruise-package/CreatePackageForm";
import { AdminPage } from "@/components/admin/ui";

export default function NewCruisePackagePage() {
  return (
    <AdminPage
      title="New package"
      description="Start with the basics. It is created hidden; add amenities, images and booking rules on the next screen, then publish."
      back={{ href: "/admin/cruise-packages", label: "All packages" }}
      // Same frame as the package editor: form column plus a preview rail from lg.
      width="default"
    >
      <CreatePackageForm />
    </AdminPage>
  );
}
