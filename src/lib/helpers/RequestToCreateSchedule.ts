/**
 * `TEventType` ("schedule.existing" | "schedule.create") was deleted with the
 * notes rewrite in 2026-08-decouple-slots. The webhook no longer branches on an
 * event kind — there is one confirm path — so the union is inlined here for the
 * one caller that still names the two states.
 */
type TEventType = {
  "schedule.existing": "schedule.existing";
  "schedule.create": "schedule.create";
};

export function decideCreateOrExisting(
  scheduleId: string | undefined,
): TEventType["schedule.create"] | TEventType["schedule.existing"] {
  if (!scheduleId) return "schedule.create";

  return "schedule.existing";
}
