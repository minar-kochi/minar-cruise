import BlogForm from "@/components/admin/blog/form/blog-form";
import { AdminPage, EmptyState, SectionSkeleton } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { db } from "@/db";
import { SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

export const metadata: Metadata = { title: "Edit blog post" };

interface IUpdateBlogProps {
  params: { blogId: string };
  searchParams: {};
}

export default async function UpdateBlog({
  params: { blogId },
}: IUpdateBlogProps) {
  const blog = await db.blog.findUnique({
    where: {
      id: blogId,
    },
  });

  return (
    <AdminPage
      title={blog ? `Edit "${blog.title}"` : "Edit blog post"}
      back={{ href: "/admin/blog/view", label: "All posts" }}
      width="default"
    >
      {blog ? (
        <Suspense fallback={<SectionSkeleton sections={2} rows={4} />}>
          <BlogForm type="UPDATE" prefill={blog} />
        </Suspense>
      ) : (
        <EmptyState
          icon={SearchX}
          title="Post not found"
          description="It may have been deleted. Pick a post from the list."
          action={
            <Button asChild variant="outline" size="sm">
              <Link href="/admin/blog/view">All posts</Link>
            </Button>
          }
        />
      )}
    </AdminPage>
  );
}
