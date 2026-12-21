"use client";

import { trpc } from "@/app/_trpc/client";
import {
  ActionBar,
  AdminDialog,
  FieldError,
  FormError,
  FormField,
} from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  addDaysToKey,
  formatIstDateTime,
  istInstant,
  istMinutesFromInput,
  istToday,
  parseIstDayKey,
} from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { $Enums } from "@prisma/client";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";

/** Radix Select cannot hold an empty value, so "never called" gets a name. */
const NOT_CALLED = "NONE";
type TChoice = $Enums.LEAD_STATUS | typeof NOT_CALLED;

const OUTCOMES: { value: TChoice; label: string }[] = [
  { value: "UNREACHABLE", label: "No answer, try again" },
  { value: "CONTACTED", label: "Spoke to them, call back" },
  { value: "CONVERTED", label: "Booked" },
  { value: "NOT_INTERESTED", label: "Not interested, stop calling" },
  { value: "GAVE_UP", label: "No response, give up" },
  { value: NOT_CALLED, label: "Not called yet (undo)" },
];

const needsCallBack = (c: TChoice) => c === "UNREACHABLE" || c === "CONTACTED";

type TQuickPick = "1H" | "3H" | "EVENING" | "TOMORROW" | "CUSTOM";

/** Every option is an IST wall-clock time, whatever zone the browser is in. */
function quickPicks(now: Date): { value: TQuickPick; label: string; at: Date | null }[] {
  const today = istToday(now);
  const evening = istInstant(today, 18 * 60);
  return [
    { value: "1H", label: "In 1 hour", at: new Date(now.getTime() + 60 * 60_000) },
    { value: "3H", label: "In 3 hours", at: new Date(now.getTime() + 3 * 60 * 60_000) },
    // Only while 6 PM is still ahead and more than an hour away.
    ...(evening.getTime() - now.getTime() > 60 * 60_000
      ? [{ value: "EVENING" as const, label: "This evening, 6 PM", at: evening }]
      : []),
    {
      value: "TOMORROW",
      label: "Tomorrow, 10 AM",
      at: istInstant(addDaysToKey(today, 1), 10 * 60),
    },
    { value: "CUSTOM", label: "Pick a time", at: null },
  ];
}

export type TLeadForDialog = {
  id: string;
  kind: "CHECKOUT" | "CALL_LIST";
  name: string;
  leadStatus: $Enums.LEAD_STATUS | null;
  leadNote: string | null;
  callAttempts: number;
};

export type TSavedLead = {
  id: string;
  leadStatus: $Enums.LEAD_STATUS | null;
  leadNote: string | null;
  leadUpdatedAt: Date | null;
  followUpAt: Date | null;
  callAttempts: number;
};

/**
 * One instance per table, fed the clicked row. `onSaved` lets the table patch
 * the row in its cache rather than refetch every loaded page.
 */
export function LeadFollowUpDialog({
  lead,
  open,
  onOpenChange,
  onSaved,
}: {
  lead: TLeadForDialog | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (saved: TSavedLead) => void;
}) {
  const [outcome, setOutcome] = useState<TChoice>("UNREACHABLE");
  const [pick, setPick] = useState<TQuickPick>("3H");
  const [customDay, setCustomDay] = useState("");
  const [customTime, setCustomTime] = useState("10:00");
  const [note, setNote] = useState("");
  const [now, setNow] = useState(() => new Date());

  // Re-seed every time a lead is opened. The usual call is "no answer", so
  // that is the default, not whatever was logged last time.
  useEffect(() => {
    if (open && lead) {
      const at = new Date();
      setNow(at);
      setOutcome("UNREACHABLE");
      setPick("3H");
      setCustomDay(addDaysToKey(istToday(at), 1));
      setCustomTime("10:00");
      setNote(lead.leadNote ?? "");
    }
  }, [open, lead]);

  const picks = quickPicks(now);
  const customAt = (() => {
    const day = parseIstDayKey(customDay);
    const minutes = istMinutesFromInput(customTime);
    return day && minutes !== null ? istInstant(day, minutes) : null;
  })();
  const followUpAt = needsCallBack(outcome)
    ? pick === "CUSTOM"
      ? customAt
      : (picks.find((p) => p.value === pick)?.at ?? null)
    : null;

  const utils = trpc.useUtils();
  const { mutate, isPending, error, reset } = trpc.admin.leads.update.useMutation({
    onSuccess(saved) {
      if (onSaved) onSaved(saved);
      else utils.admin.leads.list.invalidate();
      utils.admin.leads.counts.invalidate();
      toast.success(
        saved.followUpAt
          ? `Saved. Call again ${formatIstDateTime(saved.followUpAt)}.`
          : "Saved.",
      );
      onOpenChange(false);
    },
  });

  // Mirrors the server's check, so the operator sees it before saving.
  const callBackError =
    needsCallBack(outcome) && pick === "CUSTOM" && customAt && customAt <= now
      ? "That time has already passed."
      : undefined;

  function save() {
    if (!lead) return;
    mutate({
      bookingId: lead.id,
      kind: lead.kind,
      status: outcome === NOT_CALLED ? null : outcome,
      followUpAt,
      note: note.trim() || null,
    });
  }

  const callNumber = (lead?.callAttempts ?? 0) + 1;

  return (
    <AdminDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
      hideClose={isPending}
      title={lead ? `Log a call with ${lead.name}` : "Log a call"}
      description={
        lead && lead.callAttempts > 0
          ? `This is call ${callNumber}. ${lead.callAttempts} logged so far.`
          : "First call. If they don't pick up, pick when to try again: the lead comes back to To call at that time."
      }
      footer={
        <ActionBar
          secondary={
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
          }
          primary={
            <Button
              type="button"
              disabled={
                isPending ||
                !lead ||
                (needsCallBack(outcome) && (!followUpAt || !!callBackError))
              }
              onClick={save}
            >
              {isPending ? (
                <>
                  <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />
                  Saving
                </>
              ) : (
                "Save"
              )}
            </Button>
          }
        />
      }
    >
      <div className="space-y-4">
        <FormError>{error?.message}</FormError>

        <FormField id="lead-outcome" label="What happened">
          <Select value={outcome} onValueChange={(v) => setOutcome(v as TChoice)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {OUTCOMES.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>

        {needsCallBack(outcome) ? (
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Call again</legend>
            <div
              role="group"
              aria-label="When to call again"
              className="flex flex-wrap gap-1.5"
            >
              {picks.map((p) => {
                const on = pick === p.value;
                return (
                  <Button
                    key={p.value}
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-pressed={on}
                    onClick={() => setPick(p.value)}
                    className={cn(
                      "h-10 transition-colors duration-150 md:h-8",
                      on &&
                        "border-primary/40 bg-brand-subtle font-medium text-brand-subtle-foreground hover:bg-brand-subtle hover:text-brand-subtle-foreground",
                    )}
                  >
                    {p.label}
                  </Button>
                );
              })}
            </div>

            {pick === "CUSTOM" ? (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <FormField id="lead-callback-day" label="Date">
                  <Input
                    type="date"
                    min={istToday(now)}
                    value={customDay}
                    onChange={(e) => setCustomDay(e.target.value)}
                  />
                </FormField>
                <FormField id="lead-callback-time" label="Time (IST)">
                  <Input
                    type="time"
                    value={customTime}
                    onChange={(e) => setCustomTime(e.target.value)}
                  />
                </FormField>
              </div>
            ) : null}

            <p className="mt-2 text-sm text-muted-foreground">
              {followUpAt
                ? `Back in To call ${formatIstDateTime(followUpAt)}.`
                : "Pick a date and time."}
            </p>
            <FieldError>{callBackError}</FieldError>
          </fieldset>
        ) : null}

        <FormField
          id="lead-note"
          label="Note"
          optional
          help="What they said. Whoever calls next will see it."
        >
          <Textarea
            rows={3}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </FormField>
      </div>
    </AdminDialog>
  );
}
