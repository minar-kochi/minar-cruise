"use client";

import { trpc } from "@/app/_trpc/client";
import {
  ActionBar,
  AdminDialog,
  FormError,
  FormField,
} from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { toQuery, type TCustomerFilters } from "./customerFilters";

/**
 * Put one person, or everyone matching the current filters, on the call list
 * (Admin > Leads). People already being worked are skipped by the server.
 */
export function AddToCallListDialog({
  open,
  onOpenChange,
  target,
  defaultReason,
  onAddedOne,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target:
    | { kind: "one"; key: string; name: string }
    | { kind: "all"; filters: TCustomerFilters; total: number }
    | null;
  defaultReason: string;
  /**
   * One person added: the table flips that row in place. Without it (and
   * always for "add everyone matching") the list is refetched.
   */
  onAddedOne?: (key: string) => void;
}) {
  const [reason, setReason] = useState(defaultReason);
  useEffect(() => {
    if (open) setReason(defaultReason);
  }, [open, defaultReason]);

  const utils = trpc.useUtils();
  const { mutate, isPending, error, reset } = trpc.admin.people.addToCallList.useMutation({
    onSuccess({ added, skipped }) {
      if (target?.kind === "one" && onAddedOne) onAddedOne(target.key);
      else utils.admin.people.list.invalidate();
      utils.admin.leads.list.invalidate();
      utils.admin.leads.counts.invalidate();
      toast.success(
        added === 0
          ? "Everyone there is already on the call list."
          : `${added} added to the call list${skipped ? `, ${skipped} already on it` : ""}.`,
      );
      onOpenChange(false);
    },
  });

  function add() {
    if (!target) return;
    mutate(
      target.kind === "one"
        ? { keys: [target.key], reason: reason.trim() || null }
        : { filters: toQuery(target.filters), reason: reason.trim() || null },
    );
  }

  const who =
    target?.kind === "one"
      ? target.name
      : target
        ? `${target.total} ${target.total === 1 ? "person" : "people"}`
        : "";

  return (
    <AdminDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
      hideClose={isPending}
      title={`Add ${who} to the call list?`}
      description={
        <>
          They appear under To call in{" "}
          <Link href="/admin/leads" className="underline underline-offset-2">
            Leads
          </Link>
          , with the reason below. Anyone already on the list is left as it is.
        </>
      }
      footer={
        <ActionBar
          secondary={
            <Button type="button" variant="outline" disabled={isPending} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
          }
          primary={
            <Button type="button" disabled={isPending || !target} onClick={add}>
              {isPending ? (
                <>
                  <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />
                  Adding
                </>
              ) : (
                "Add to call list"
              )}
            </Button>
          }
        />
      }
    >
      <div className="space-y-4">
        <FormError>{error?.message}</FormError>
        <FormField
          id="call-list-reason"
          label="Why call them"
          optional
          help="Whoever rings them sees this first."
        >
          <Input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
        </FormField>
      </div>
    </AdminDialog>
  );
}
