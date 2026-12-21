import BlogForm from "@/components/admin/blog/form/blog-form";
import { AdminPage } from "@/components/admin/ui";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "New blog post" };

export default function AddBlog() {
  return (
    <AdminPage
      title="New blog post"
      back={{ href: "/admin/blog/view", label: "All posts" }}
      width="default"
    >
      <BlogForm type="CREATE" />
    </AdminPage>
  );
}
