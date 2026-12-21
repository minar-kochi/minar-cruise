import DisplayBlog from "@/components/admin/blog/DisplayBlog";
import { AdminPage } from "@/components/admin/ui";
import { getBlogDetailsFromSlug } from "@/db/data/dto/blog";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Post preview" };

export default async function blogPage({
  params: { blogSlug },
}: {
  params: { blogSlug: string };
}) {
  const data = await getBlogDetailsFromSlug({ blogSlug });
  if (!data) return;

  return (
    <AdminPage
      title="Post preview"
      description="As it appears on the public blog."
      back={{ href: "/admin/blog/view", label: "All posts" }}
      width="default"
    >
      <div className="overflow-hidden rounded-lg border bg-white">
        <DisplayBlog
          author={data.author}
          title={data.title}
          selectedImg={data.image.url}
          content={data.content}
        />
      </div>
    </AdminPage>
  );
}
