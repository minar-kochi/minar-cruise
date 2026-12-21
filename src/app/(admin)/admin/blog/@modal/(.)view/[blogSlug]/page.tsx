import { Modal } from "@/app/(admin)/admin/booking/@modal/(.)change/[bookingId]/modal";
import DisplayBlog from "@/components/admin/blog/DisplayBlog";
import { getBlogDetailsFromSlug } from "@/db/data/dto/blog";

export default async function page({
  params,
}: {
  params: { blogSlug: string };
}) {
  const data = await getBlogDetailsFromSlug({ blogSlug: params.blogSlug });
  if (!data) return;
  return (
    <Modal
      title="Post preview"
      description="As it appears on the public blog."
      size="xl"
    >
      {/* The public blog's own white page, framed like the full preview route. */}
      <div className="overflow-hidden rounded-lg border bg-white">
        <DisplayBlog
          author={data.author}
          title={data.title}
          selectedImg={data?.image?.url}
          content={data.content}
        />
      </div>
    </Modal>
  );
}
