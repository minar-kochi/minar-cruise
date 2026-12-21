"use client";

import ScheduleDatePicker from "@/components/admin/dashboard/Schedule/ScheduleDatePicker";
import { useAppSelector } from "@/hooks/adminStore/reducer";
import { trpc } from "@/app/_trpc/client";
import { useForm, Controller } from "react-hook-form";
import toast from "react-hot-toast";
import { useRouter } from "next/navigation";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { scheduleIdAndPackageTitleSelector } from "@/lib/features/schedule/selector";
import { Button } from "@/components/ui/button";
import {
  ActionBar,
  FormError,
  FormField,
  SubmitButton,
} from "@/components/admin/ui";

/**
 * Move one booking to another sailing. Shared by the full page and the
 * intercepted modal, which differ only in their frame.
 */
export default function ChangeBookingForm({
  bookingId,
  scheduleId,
  warnWithoutCurrentSchedule = false,
  wide = false,
}: {
  bookingId: string;
  /** The sailing the booking is on now; it is disabled in the list. */
  scheduleId: string;
  /** The full-page route has always toasted when the URL lacks ?scheduleId. */
  warnWithoutCurrentSchedule?: boolean;
  /** Date and sailing side by side from sm (the full page; the modal is narrow). */
  wide?: boolean;
}) {
  const router = useRouter();
  const { handleSubmit, control } = useForm({
    defaultValues: {
      scheduleId: "",
    },
  });

  const options = useAppSelector((state) =>
    scheduleIdAndPackageTitleSelector(state),
  );

  const {
    mutate: mutateScheduleIdOfBooking,
    isPending,
    error,
  } = trpc.admin.booking.changeBookingSchedule.useMutation({
    onMutate() {
      toast.loading(`Moving booking`);
    },
    onSuccess() {
      toast.dismiss();
      toast.success(`Booking moved.`);
      router.back();
    },
    onError(error) {
      toast.dismiss();
      toast.error(error.message);
    },
  });

  const onSubmit = ({ scheduleId: toScheduleId }: { scheduleId: string }) => {
    if (warnWithoutCurrentSchedule && scheduleId === "") {
      toast.error("Couldn't tell which sailing this booking is on now.");
    }
    mutateScheduleIdOfBooking({
      idOfBookingToBeUpdated: bookingId,
      toScheduleId: toScheduleId,
    });
  };

  return (
    <form className="space-y-4" onSubmit={handleSubmit(onSubmit)}>
      <div className={wide ? "grid gap-4 sm:grid-cols-2 sm:items-start" : "space-y-4"}>
      <div>
        <p className="text-sm font-medium leading-none">Date</p>
        <div className="mt-1.5">
          <ScheduleDatePicker />
        </div>
      </div>

      <Controller
        name="scheduleId"
        control={control}
        rules={{ required: "Choose the sailing to move this booking to." }}
        render={({ field, fieldState }) => (
          <Select onValueChange={field.onChange}>
            <FormField
              id="change-booking-to"
              label="Move to"
              help="Sailings on that date. Its current sailing is greyed out."
              error={fieldState.error?.message}
            >
              <SelectTrigger>
                <SelectValue placeholder="Choose a sailing" />
              </SelectTrigger>
            </FormField>
            <SelectContent>
              <SelectGroup>
                {options.map((item, i) => {
                  return (
                    <SelectItem
                      key={`${item.label}-${item.value}-${i}-change-booking`}
                      value={item.value}
                      disabled={item.value === scheduleId}
                    >
                      {item.label}
                    </SelectItem>
                  );
                })}
              </SelectGroup>
            </SelectContent>
          </Select>
        )}
      />
      </div>

      <FormError>{error?.message}</FormError>

      <ActionBar
        secondary={
          <Button type="button" variant="outline" onClick={() => router.back()}>
            Cancel
          </Button>
        }
        primary={
          <SubmitButton pending={isPending} pendingLabel="Moving">
            Move booking
          </SubmitButton>
        }
      />
    </form>
  );
}
