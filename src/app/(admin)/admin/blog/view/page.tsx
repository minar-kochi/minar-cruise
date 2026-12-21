import BlogListTable from "@/components/admin/blog/BlogListTable";
import { AdminPage } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { BLOG_INITIAL_QUERY_LIMIT } from "@/constants/config";
import { getBlogsListDTO } from "@/db/data/dto/blog";
import { TBlogsInfinityQueryPropsValidation } from "@/lib/validators/blogs";
import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Blog" };

export default async function page() {
  const data = await getBlogsListDTO({ limit: BLOG_INITIAL_QUERY_LIMIT });
  let nextCursor: TBlogsInfinityQueryPropsValidation["cursor"] | undefined =
    undefined;

  if (data && data.length > BLOG_INITIAL_QUERY_LIMIT) {
    const nextItem = data.pop();
    nextCursor = nextItem?.id;
  }

  const initialData = {
    blogs: data,
    nextCursor,
  };

  return (
    <AdminPage
      title="Blog"
      description="Posts on the public blog. Drafts stay hidden until published."
      width="full"
      actions={
        <Button asChild>
          <Link href="/admin/blog/create">
            <Plus className="mr-1.5 size-4" aria-hidden />
            New post
          </Link>
        </Button>
      }
    >
      <BlogListTable initialData={initialData} />
    </AdminPage>
  );
}
