"use client";

import { trpc } from "@/app/_trpc/client";
import {
  ConfirmDialog,
  DataCell,
  DataRow,
  DataTable,
  EmptyState,
  MobileCard,
  ToneBadge,
  type DataColumn,
} from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BLOG_INFINITE_QUERY_LIMIT, VIEW_BEFORE_PX } from "@/constants/config";
import { TGetBlogsListDTO } from "@/db/data/dto/blog";
import { formatIstDate } from "@/lib/datetime";
import {
  Eye,
  FileText,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import toast from "react-hot-toast";
import { useInView } from "react-intersection-observer";

type Post = NonNullable<TGetBlogsListDTO>[number];

const COLUMNS: DataColumn[] = [
  { key: "post", header: "Post" },
  { key: "author", header: "Author", hideBelow: "md", className: "w-40" },
  { key: "status", header: "Status", className: "w-28" },
  { key: "created", header: "Created", hideBelow: "lg", className: "w-28" },
  { key: "actions", header: "Actions", srOnly: true, className: "w-12" },
];

function PostStatus({ status }: { status: Post["blogStatus"] }) {
  return status === "PUBLISHED" ? (
    <ToneBadge tone="success">Published</ToneBadge>
  ) : (
    <ToneBadge tone="neutral">Draft</ToneBadge>
  );
}

/**
 * The admin's list of blog posts: a table from `md`, cards on phones. Same
 * infinite query, initial data and delete mutation as before; deleting now
 * asks first.
 */
export default function BlogListTable({
  initialData,
}: {
  initialData: {
    blogs: TGetBlogsListDTO;
    nextCursor: string | undefined;
  };
}) {
  const [toDelete, setToDelete] = useState<{
    id: string;
    title: string;
  } | null>(null);
  // Separate from the post so the dialog's copy survives its closing animation.
  const [deleteOpen, setDeleteOpen] = useState(false);

  const utils = trpc.useUtils();
  const infiniteQueryInput = { limit: BLOG_INFINITE_QUERY_LIMIT };
  const { data, isFetchingNextPage, fetchNextPage, hasNextPage } =
    trpc.admin.blog.fetchBlogsInfinityQuery.useInfiniteQuery(
      infiniteQueryInput,
      {
        getNextPageParam: (lastPage) => lastPage.nextCursor,
        initialData: {
          pages: [
            {
              // superjson revives Dates on both sides of this boundary, so the
              // server-rendered initialData and client results share a shape.
              blogs: initialData?.blogs ?? [],
              nextCursor: initialData?.nextCursor ?? undefined,
            },
          ],
          pageParams: [null],
        },
      },
    );

  const { ref } = useInView({
    threshold: 0,
    rootMargin: `${VIEW_BEFORE_PX}px 0px`,
    onChange(inView, entry) {
      if (entry.isIntersecting) {
        fetchNextPage();
      }
    },
  });

  const { mutateAsync: deleteBlog } = trpc.admin.blog.deleteBlog.useMutation({
    onMutate() {
      toast.loading("Deleting post");
    },
    onError() {
      toast.dismiss();
      toast.error("Couldn't delete the post. Try again.");
    },
    onSuccess(deletedId) {
      utils.admin.blog.fetchBlogsInfinityQuery.setInfiniteData(
        infiniteQueryInput,
        (old) => {
          if (!old) return old;
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              blogs: page.blogs.filter((blog) => blog.id !== deletedId),
            })),
          };
        },
      );
      toast.dismiss();
      toast.success("Post deleted.");
    },
  });

  const posts = data?.pages.flatMap((page) => page.blogs ?? []) ?? [];

  const rowMenu = (post: Post) => (
    // Non-modal so handing focus to the confirm dialog never leaves the page inert.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          // 44px tap target on the phone card; the table's 32px from md.
          className="size-11 md:size-8"
          title="Post actions"
          aria-label={`Actions for ${post.title}`}
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem asChild>
          <Link href={`/admin/blog/view/${post.blogSlug}`}>
            <Eye className="mr-2 size-4" aria-hidden />
            Preview
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href={`/admin/blog/update/${post.id}`}>
            <Pencil className="mr-2 size-4" aria-hidden />
            Edit post
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-danger focus:bg-danger-subtle focus:text-danger"
          onSelect={() => {
            setToDelete({ id: post.id, title: post.title });
            setDeleteOpen(true);
          }}
        >
          <Trash2 className="mr-2 size-4" aria-hidden />
          Delete post
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      <DataTable
        caption="Blog posts"
        columns={COLUMNS}
        bounded={false}
        isEmpty={posts.length === 0}
        empty={
          <EmptyState
            icon={FileText}
            title="No posts yet"
            description="Write a post. It stays a hidden draft until you publish it."
            action={
              <Button asChild size="sm" variant="outline">
                <Link href="/admin/blog/create">
                  <Plus className="mr-1.5 size-4" aria-hidden />
                  New post
                </Link>
              </Button>
            }
          />
        }
        cards={posts.map((post, index) => (
          <MobileCard
            key={`${post.id}-${index}`}
            href={`/admin/blog/view/${post.blogSlug}`}
            label={`Preview ${post.title}`}
            title={<span className="line-clamp-2">{post.title}</span>}
            meta={[
              post.shortDes,
              `${post.author}, ${formatIstDate(post.createdAt, "dateLong")}`,
            ]}
            status={<PostStatus status={post.blogStatus} />}
            menu={rowMenu(post)}
          />
        ))}
        footer={
          // The sentinel loads the next page as it scrolls into view. Only
          // while there is one: an always-on footer was an empty bar under
          // every short list.
          hasNextPage || isFetchingNextPage ? (
            <div ref={ref} className="flex min-h-5 items-center justify-center">
              {isFetchingNextPage ? (
                <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                  Loading more posts
                </span>
              ) : null}
            </div>
          ) : undefined
        }
      >
        {posts.map((post, index) => (
          <DataRow key={`${post.id}-${index}`}>
            <DataCell className="min-w-[16rem] py-1.5">
              <div className="flex items-center gap-3">
                <Image
                  src={post.image.url}
                  alt=""
                  width={96}
                  height={64}
                  className="hidden h-9 w-12 shrink-0 rounded bg-muted object-cover sm:block"
                />
                <div className="min-w-0">
                  <Link
                    href={`/admin/blog/view/${post.blogSlug}`}
                    className="line-clamp-1 rounded-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {post.title}
                  </Link>
                  <p className="line-clamp-1 text-xs text-muted-foreground">
                    {post.shortDes}
                  </p>
                </div>
              </div>
            </DataCell>
            <DataCell hideBelow="md" className="text-muted-foreground">
              {post.author}
            </DataCell>
            <DataCell>
              <PostStatus status={post.blogStatus} />
            </DataCell>
            <DataCell hideBelow="lg" className="whitespace-nowrap tabular-nums">
              {formatIstDate(post.createdAt, "dateSlash")}
            </DataCell>
            <DataCell align="right" className="py-1">
              {rowMenu(post)}
            </DataCell>
          </DataRow>
        ))}
      </DataTable>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={toDelete ? `Delete "${toDelete.title}"?` : "Delete this post?"}
        description="It is removed from the public blog and its link returns 404. This cannot be undone."
        confirmLabel="Delete post"
        pendingLabel="Deleting"
        onConfirm={() =>
          toDelete ? deleteBlog({ id: toDelete.id }) : undefined
        }
      />
    </>
  );
}
