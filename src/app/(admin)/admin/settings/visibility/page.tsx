import SectionVisibilityForm from "@/components/admin/site-config/SectionVisibilityForm";
import { AdminPage } from "@/components/admin/ui";

export default function VisibilitySettingsPage() {
  return (
    <AdminPage
      title="Show / hide sections"
      description="Turn navigation links and whole pages on or off. Changes go live straight away."
      // Links and pages side by side from lg.
      width="default"
    >
      <SectionVisibilityForm />
    </AdminPage>
  );
}
