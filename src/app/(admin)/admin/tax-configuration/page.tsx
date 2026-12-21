import TaxConfigForm from "@/components/admin/tax-config/TaxConfigForm";
import { AdminPage } from "@/components/admin/ui";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Tax (GST)" };

export default function TaxConfigurationPage() {
  return (
    <AdminPage
      title="Tax (GST)"
      description="The GST rate, SAC code and GSTIN charged on bookings and printed on tickets."
      width="form"
    >
      <TaxConfigForm />
    </AdminPage>
  );
}
