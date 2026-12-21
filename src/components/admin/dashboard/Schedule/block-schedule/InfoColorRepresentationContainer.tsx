import { cn } from "@/lib/utils";
import React from "react";

/**
 * One legend entry for the range calendar: a sample day number styled the way
 * the calendar styles it, then what that style means, in words.
 */
export default function InfoColorRepresentationContainer({
  sampleClassName,
  sample = "12",
  description,
}: {
  sampleClassName: string;
  sample?: string;
  description: string;
}) {
  return (
    <span className="flex items-center gap-2 text-sm text-muted-foreground">
      <span
        className={cn(
          "grid h-6 min-w-6 place-items-center rounded-md bg-muted px-1 text-xs tabular-nums",
          sampleClassName,
        )}
        aria-hidden
      >
        {sample}
      </span>
      {description}
    </span>
  );
}
