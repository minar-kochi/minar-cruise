import { FOUR_MINUTE, MAX_EVENT_RETRY_WEBHOOK_COUNT } from "@/constants/config";
import {
  createEventorThrow,
  getEventById,
  updateEventProcessingTimestamp,
  UpdateFailedCount,
} from "@/db/data/dto/events";
import { isOlderThan } from "@/lib/utils";
import { Events } from "@prisma/client";
type TProcessEvent = {
  event: Events | null;
  eventId: string;
  metadata: any;
  payload: any;
};

type EVENT_ACTION =
  | "NEW_EVENT"
  | "RETRY"
  | "UNPROCESSABLE_CONTENT"
  | "EVENT_CREATION_FAILED"
  | "SUCCESS"
  | "PROCESSING"
  | "IGNORED";

type ReturnEvent = { event: Events };
type ReturnAction =
  | { action: "EVENT_CREATION_FAILED"; event: null }
  | ({ action: "NEW_EVENT" } & ReturnEvent)
  | ({ action: "RETRY" } & ReturnEvent)
  | ({ action: "UNPROCESSABLE_CONTENT" } & ReturnEvent)
  | ({ action: "SUCCESS" } & ReturnEvent)
  | ({ action: "PROCESSING" } & ReturnEvent)
  | ({ action: "IGNORED" } & ReturnEvent);

export async function processEvent({
  event,
  eventId,
  metadata,
  payload,
}: TProcessEvent): Promise<ReturnAction> {
  if (!event) {
    try {
      const newEvent = await createEventorThrow({
        eventId,
        status: "PROCESSING",
        description: "Processing Booking information",
        metadata,
        payload,
      });
      if (!newEvent.id) {
        return { action: "EVENT_CREATION_FAILED", event: null };
      }

      return { action: "NEW_EVENT", event: newEvent };
    } catch (error) {
      /**
       * `Events.eventId` is UNIQUE, so losing the insert race is not a failure —
       * it means a concurrent delivery of this same event got there first. Fall
       * through to the status machine below with the row that won, which will
       * answer PROCESSING (in flight) or SUCCESS (already done).
       *
       * Distinguished from a real insert failure on purpose: mapping this to
       * EVENT_CREATION_FAILED would return 422 and have Razorpay retry a
       * delivery that is already being handled.
       */
      const winner = await getEventById(eventId);
      if (winner) {
        event = winner;
      } else {
        return { action: "EVENT_CREATION_FAILED", event: null };
      }
    }
  }

  switch (event.status) {
    case "FAILED": {
      if (event.FailedCount >= MAX_EVENT_RETRY_WEBHOOK_COUNT) {
        return {
          action: "UNPROCESSABLE_CONTENT",
          event,
        };
      }
      await UpdateFailedCount(event.id);
      return {
        action: "RETRY",
        event,
      };
    }
    case "PROCESSING": {
      // event got stuck! or failed to completed half way.
      const lastAttempt = event.lastProcessingAttempt;
      const isOlder = isOlderThan(lastAttempt, FOUR_MINUTE);
      if (isOlder) {
        /**
         * The request failed to create booking and update the event, so we are
         * safe to retry the logic.
         *
         * Claim the retry by stamping `lastProcessingAttempt` first. Nothing
         * refreshed it before — `createEventorThrow` set it once and neither
         * this branch nor `UpdateFailedCount` touched it — so once a row aged
         * past four minutes EVERY later delivery took this branch immediately.
         * The 202 back-pressure never came back, and two deliveries could run
         * the handler at the same time indefinitely. Re-stamping puts the row
         * back inside the window so the next delivery gets 202 again.
         */
        await updateEventProcessingTimestamp(event.id);
        return {
          action: "RETRY",
          event,
        };
      }
      return {
        action: "PROCESSING",
        event,
      };
    }
    case "SUCCESS": {
      return {
        action: "SUCCESS",
        event,
      };
    }
    case "IGNORED": {
      /**
       * Terminal, like SUCCESS. A redelivery of an event type this route does
       * not dispatch must be acknowledged, not re-entered.
       *
       * This switch has no trailing return on purpose: it is exhaustive over
       * PROCESSING_STATUS, so adding a status to the enum without handling it
       * here is a compile error rather than a silent fall-through returning
       * `undefined` into `route.ts`.
       */
      return {
        action: "IGNORED",
        event,
      };
    }
  }
}
