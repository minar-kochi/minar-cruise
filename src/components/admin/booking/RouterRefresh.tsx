"use client";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { RefreshCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

/** Re-runs the current route's server components (fresh data, same page). */
export default function RouterRefreshButton({
  className,
  variant = "outline",
}: {
  className?: string;
  variant?: ButtonProps["variant"];
}) {
  const router = useRouter();
  // Only for the spinner: router.refresh() itself is unchanged.
  const [refreshing, startTransition] = useTransition();
  return (
    <Button
      type="button"
      variant={variant}
      size="icon"
      title="Refresh data"
      aria-label="Refresh data"
      className={cn("size-9", className)}
      onClick={() => startTransition(() => router.refresh())}
    >
      <RefreshCcw
        className={cn("size-4", refreshing && "animate-spin")}
        aria-hidden
      />
    </Button>
  );
}
