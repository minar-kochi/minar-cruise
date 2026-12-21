import CustomersTable from "@/components/admin/customers/CustomersTable";
import { AdminPage } from "@/components/admin/ui";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Customers" };

export default function CustomersPage() {
  return (
    <AdminPage
      title="Customers"
      description="Everyone who booked or tried to book, with duplicate records combined by phone and email. Find who to invite back and add them to the call list."
      width="full"
    >
      <CustomersTable />
    </AdminPage>
  );
}
