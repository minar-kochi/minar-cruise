"use client";

import {
  BlogFormValidators,
  TBlogFormValidators,
} from "@/lib/validators/BlogFormValidators";
import { zodResolver } from "@hookform/resolvers/zod";
import { MDXEditorMethods } from "@mdxeditor/editor";
import { Eye, ImageIcon } from "lucide-react";
import { Suspense, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { trpc } from "@/app/_trpc/client";
import toast from "react-hot-toast";
import { useRouter } from "next/navigation";
import ChooseImg from "@/components/admin/blog/ChooseImg";
import Image from "next/image";
import DisplayBlog from "@/components/admin/blog/DisplayBlog";
import { ForwardRefEditor } from "@/components/admin/blog/ForwardRefEditor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Blog } from "@prisma/client";
import {
  AdminDialog,
  AdminSection,
  FieldError,
  FormField,
  SaveBar,
} from "@/components/admin/ui";

const TRACKED = [
  "title",
  "blogSlug",
  "author",
  "shortDes",
  "content",
  "imageId",
  "blogStatus",
] as const;

interface IBlogFormProps {
  type: "CREATE" | "UPDATE";
  prefill?: Blog;
}

export default function BlogForm({ type, prefill }: IBlogFormProps) {
  const router = useRouter();
  const EditorRef = useRef<MDXEditorMethods | null>(null);
  const [selectedImageId, setSelectedImageId] = useState<string>("");
  const [imagePickerOpen, setImagePickerOpen] = useState(false);

  const { mutate: updateBlog, isPending: isUpdating } =
    trpc.admin.blog.updateBlog.useMutation({
      onMutate() {
        toast.loading("Saving post");
      },
      onError(error) {
        toast.dismiss();
        toast.error(error.message);
      },
      onSuccess() {
        toast.dismiss();
        toast.success("Post saved.");
        router.push("/admin/blog/view");
        reset();
      },
    });
  const { mutate: addBlog, isPending: isAdding } =
    trpc.admin.blog.addBlog.useMutation({
      onMutate() {
        toast.loading("Creating post");
      },
      onError(error) {
        toast.dismiss();
        toast.error(error.message);
      },
      onSuccess() {
        toast.dismiss();
        toast.success("Post created.");
        reset();
      },
    });

  const { fetch } = trpc.useUtils().admin.blog.checkSlug;

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
    getValues,
    setValue,
    watch,
    reset,
  } = useForm<TBlogFormValidators>({
    resolver: zodResolver(BlogFormValidators),
    defaultValues: {
      author: prefill?.author,
      blogSlug: prefill?.blogSlug,
      blogStatus: prefill?.blogStatus,
      content: prefill?.content,
      imageId: prefill?.imageId,
      shortDes: prefill?.shortDes,
      title: prefill?.title,
    },
  });

  const onSubmitBlog = async (data: TBlogFormValidators) => {
    // UPDATE BLOG
    if (type === "UPDATE") {
      if (!prefill) {
        toast.error("Couldn't save. Reload the page and try again.");
        return;
      }
      updateBlog({ ...data, id: prefill.id });
      return;
    }

    // CREATE BLOG

    // Check if the slug already exists
    const slugExists = await fetch(data.blogSlug);

    if (slugExists) {
      toast.error("That slug is taken. Choose another.");
      return;
    }

    addBlog(data);
    router.push("/admin/blog/view");
  };

  watch();
  // Display only: compares what is on screen with what the form opened with,
  // so the SaveBar can say "Unsaved changes" like the package editor does.
  // (setValue here does not mark fields dirty, so formState.isDirty can't.)
  const initial = useRef(getValues());
  const current = getValues();
  const changed = TRACKED.some(
    (key) => (current[key] ?? "") !== (initial.current[key] ?? ""),
  );
  const title = getValues("title");
  const author = getValues("author");
  const content = getValues("content");
  const imageId = getValues("imageId");
  const pending = isSubmitting || isAdding || isUpdating;

  return (
    <form onSubmit={handleSubmit(onSubmitBlog)} className="space-y-4">
      <AdminSection title="Post details">
        {/* Short fields in pairs from md; the long ones span both columns.
            It used to be one 672px column with the rest of the row empty. */}
        <div className="grid gap-4 md:grid-cols-2 md:items-start">
          <FormField
            id="title"
            label="Title"
            className="md:col-span-2"
            error={errors.title?.message}
          >
            <Input {...register("title")} />
          </FormField>

          <FormField
            id="blogSlug"
            label="Slug"
            help="Lowercase letters, numbers and hyphens, e.g. sunset-cruise-guide. Must be unique."
            error={errors.blogSlug?.message}
          >
            <Input
              autoCapitalize="none"
              spellCheck={false}
              {...register("blogSlug", {})}
            />
          </FormField>

          <FormField id="author" label="Author" error={errors.author?.message}>
            <Input {...register("author")} />
          </FormField>

          <FormField
            id="shortDes"
            label="Short description"
            className="md:col-span-2"
            help="Shown on the blog list and in search results. End it with a full stop."
            error={errors.shortDes?.message}
          >
            <Textarea
              className="resize-none"
              rows={3}
              {...register("shortDes")}
            />
          </FormField>

          <Select
            defaultValue={prefill?.blogStatus}
            onValueChange={(value: "DRAFT" | "PUBLISHED") => {
              setValue("blogStatus", value);
            }}
          >
            <FormField
              id="blogStatus"
              label="Status"
              help="Only published posts appear on the public blog."
              error={
                errors.blogStatus
                  ? "Choose Published or Draft. Only published posts appear on the site."
                  : undefined
              }
            >
              <SelectTrigger>
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
            </FormField>
            <SelectContent>
              <SelectItem value="DRAFT">Draft</SelectItem>
              <SelectItem value="PUBLISHED">Published</SelectItem>
            </SelectContent>
          </Select>

          <div>
            <p className="text-sm font-medium leading-none">Cover image</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-3">
              {selectedImageId ? (
                <Image
                  src={selectedImageId}
                  alt="Selected cover image"
                  width={96}
                  height={64}
                  className="h-16 w-24 rounded-md border object-cover"
                />
              ) : imageId ? (
                <span className="text-sm text-muted-foreground">
                  Current image kept
                </span>
              ) : null}
              <AdminDialog
                open={imagePickerOpen}
                onOpenChange={setImagePickerOpen}
                size="xl"
                title="Choose a cover image"
                description="Pick one from the gallery. Upload new images under Image gallery."
                trigger={
                  <Button
                    type="button"
                    variant="outline"
                    aria-invalid={errors.imageId ? true : undefined}
                  >
                    <ImageIcon className="mr-1.5 size-4" aria-hidden />
                    {imageId ? "Change image" : "Choose image"}
                  </Button>
                }
              >
                <Suspense
                  fallback={<Skeleton className="h-64 w-full rounded-md" />}
                >
                  <ChooseImg
                    onSelectImage={(imageId: string, url: string) => {
                      setValue("imageId", imageId);
                      setSelectedImageId(url);
                      // Picking closes the picker; "Load more" no longer does.
                      setImagePickerOpen(false);
                    }}
                  />
                </Suspense>
              </AdminDialog>
            </div>
            <FieldError>{errors.imageId?.message}</FieldError>
          </div>
        </div>
      </AdminSection>

      <AdminSection
        title="Content"
        description="Markdown. Headings, lists, links and tables render as they will on the site."
      >
        <Suspense fallback={<Skeleton className="h-80 w-full rounded-md" />}>
          {/* Toolbar scrolls sideways on phones and sticks under the admin
              header while writing (see InitializedMDXEditor). */}
          <ForwardRefEditor
            ref={EditorRef}
            contentEditableClassName=""
            onChange={(e) => {
              setValue("content", e);
            }}
            placeholder={<p>Start writing the post</p>}
            markdown={content ?? ""}
            className=""
          />
        </Suspense>
        <FieldError>{errors.content?.message}</FieldError>
      </AdminSection>

      {/* Same bar as the package editor: saved / unsaved on the left, one
          compact row of Preview + save on the right, even on a phone. The
          Draft / Published choice lives with the post details above. */}
      <SaveBar
        pending={pending}
        dirty={type === "CREATE" ? (changed ? true : undefined) : changed}
        label={type === "CREATE" ? "Create post" : "Save changes"}
        pendingLabel={type === "CREATE" ? "Creating" : "Saving"}
        secondary={
          <AdminDialog
            size="xl"
            title="Post preview"
            description="As it will appear on the public blog. Unsaved changes included."
            bodyClassName="px-0 pb-0 md:px-0 md:pb-0"
            trigger={
              <Button
                type="button"
                variant="outline"
                title="Preview post"
                aria-label="Preview post"
                // Icon only on phones so Preview and save share one short row.
                className="max-sm:w-10 max-sm:px-0"
              >
                <Eye className="size-4 sm:mr-1.5" aria-hidden />
                <span className="max-sm:hidden">Preview</span>
              </Button>
            }
          >
            <div className="bg-white">
              <DisplayBlog
                author={author}
                title={title}
                selectedImg={selectedImageId}
                content={content}
              />
            </div>
          </AdminDialog>
        }
      />
    </form>
  );
}
