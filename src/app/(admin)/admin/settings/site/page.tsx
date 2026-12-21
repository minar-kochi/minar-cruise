import SiteConfigForm from "@/components/admin/site-config/SiteConfigForm";
import { AdminPage } from "@/components/admin/ui";

export default function SiteSettingsPage() {
  return (
    <AdminPage
      title="Site settings"
      description="Site name, search and share defaults, and the numbers customers call."
      // Branding beside contact details from lg.
      width="default"
    >
      <SiteConfigForm />
    </AdminPage>
  );
}
