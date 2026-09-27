/**
 * `scheduleTimeDraft` — what the admin's Departs/Returns inputs show, and what
 * the Add/Update buttons send.
 *
 * The bug this pins: the draft branch returned the draft PAIR, so editing one
 * field blanked the other. A New Year sailing prefilled 23:00 -> 02:30 had its
 * Departs changed to 22:00, Returns went empty, and the save was refused for a
 * missing return time. Each field now resolves on its own.
 *
 * Driven through `resultFunc` so no store is needed; the input selectors are
 * plain property reads.
 */
import { describe, expect, it } from "vitest";
import { istInstant, type IstDayKey } from "@/lib/datetime";
import { scheduleTimeDraft } from "@/lib/features/schedule/selector";

const key = (s: string) => s as IstDayKey;

type Args = Parameters<typeof scheduleTimeDraft.resultFunc>;

const NYE_PKG = { id: "pkg-nye", startMinutesIst: 1380, duration: 210 };
const packages = [NYE_PKG] as unknown as Args[1];

function run(opts: {
  saved?: { startMinutes: number; endMinutes: number };
  draft?: { startMinutes?: number | null; endMinutes?: number | null };
  scheduleId?: string | null;
}) {
  const scheduleId = opts.scheduleId === undefined ? "s1" : opts.scheduleId;
  const currentDateSchedule = opts.saved
    ? [
        {
          id: "s1",
          packageId: NYE_PKG.id,
          startsAt: istInstant(key("2026-12-31"), opts.saved.startMinutes),
          endsAt: istInstant(key("2027-01-01"), opts.saved.endMinutes),
        },
      ]
    : [];
  const state = {
    currentDateSchedule,
    updatedDateSchedule: { packageId: NYE_PKG.id, ...opts.draft },
    draftScheduleId: opts.draft ? scheduleId : undefined,
  } as unknown as Args[0];
  return scheduleTimeDraft.resultFunc(state, packages, scheduleId);
}

describe("editing one field keeps the other", () => {
  it("changing Departs keeps the saved Returns", () => {
    expect(
      run({
        saved: { startMinutes: 1380, endMinutes: 150 },
        draft: { startMinutes: 1320 },
      }),
    ).toMatchObject({ startMinutes: 1320, endMinutes: 150, source: "draft" });
  });

  it("changing Returns keeps the saved Departs", () => {
    expect(
      run({
        saved: { startMinutes: 1380, endMinutes: 150 },
        draft: { endMinutes: 180 },
      }),
    ).toMatchObject({ startMinutes: 1380, endMinutes: 180, source: "draft" });
  });

  it("with no saved sailing, the untouched field keeps the package default", () => {
    expect(
      run({ scheduleId: null, draft: { startMinutes: 1320 } }),
    ).toMatchObject({ startMinutes: 1320, endMinutes: 150, source: "draft" });
  });

  it("a deliberately cleared field stays cleared", () => {
    expect(
      run({
        saved: { startMinutes: 1380, endMinutes: 150 },
        draft: { endMinutes: null },
      }),
    ).toMatchObject({ startMinutes: 1380, endMinutes: null, source: "draft" });
  });

  it("midnight (0) is a real draft value, not a fallback trigger", () => {
    expect(
      run({
        saved: { startMinutes: 1380, endMinutes: 150 },
        draft: { startMinutes: 0 },
      }),
    ).toMatchObject({ startMinutes: 0, endMinutes: 150, source: "draft" });
  });

  it("no draft still reads the saved sailing", () => {
    expect(run({ saved: { startMinutes: 1380, endMinutes: 150 } })).toMatchObject(
      { startMinutes: 1380, endMinutes: 150, source: "schedule" },
    );
  });
});
