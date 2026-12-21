import ChooseImg from "@/components/admin/blog/ChooseImg";
import { AdminPage, AdminSection } from "@/components/admin/ui";
import UploadBlogImage from "@/components/uploadImageDialog";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Image gallery" };

export default function ImageUpload() {
  return (
    <AdminPage
      title="Image gallery"
      description="Upload an image once, then pick it for any package or blog post. Each image can copy its URL and alt text."
      width="full"
      actions={
        <div className="w-full sm:w-auto">
          <UploadBlogImage />
        </div>
      }
    >
      <AdminSection>
        <div className="group image-upload">
          <ChooseImg showLink={true} />
        </div>
      </AdminSection>
    </AdminPage>
  );
}
