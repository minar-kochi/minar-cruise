import FacilitiesImageCard from "@/components/facilities/FacilitiesImageCard";
import Image from "next/image";
import React from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkToc from "remark-toc";

export default function DisplayBlog({
  title,
  selectedImg,
  author,
  content,
}: {
  title: string;
  selectedImg?: string;
  author: string;
  content: string;
}) {
  return (
    <div className="">
      <FacilitiesImageCard
        label="blog"
        overlapTitle={title ?? "Your title is shown here"}
        author={`By~${author}`}
      />
      <div className="mt-12 flex flex-col items-center justify-center px-4 text-center">
        <div className="">
          {selectedImg ? (
            <Image
              src={selectedImg ?? "/assets/world-map.png"}
              alt="selected image"
              width={380}
              height={380}
              // Never wider than a phone's preview sheet.
              className="h-auto w-full max-w-[380px]"
            />
          ) : (
            ""
          )}
        </div>
      </div>

      <div className="prose mx-auto mt-12 max-w-3xl px-4 pb-12 text-left">
        <Markdown
          className="break-words"
          remarkPlugins={[remarkGfm, remarkToc]}
        >
          {content ? `${content}` : ""}
        </Markdown>
      </div>
    </div>
  );
}
