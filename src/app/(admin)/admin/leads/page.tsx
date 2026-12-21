import LeadsTable from "@/components/admin/leads/LeadsTable";
import { AdminPage } from "@/components/admin/ui";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Leads" };

export default function LeadsPage() {
  return (
    <AdminPage
      title="Abandoned checkouts"
      description="Customers who filled in the booking form and left without paying. Call them while they still remember the trip."
      width="full"
    >
      <LeadsTable />
    </AdminPage>
  );
}
