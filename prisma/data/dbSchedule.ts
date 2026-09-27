import { schedulePartialId } from "../data";

/**
 * NOT WIRED UP. `prisma/seed.ts` imports this array and never inserts it, so
 * `make db-seed` creates no schedules at all — the admin dashboard is expected
 * to make them. Left in place rather than deleted because it documents the
 * shape, but note it carries no `startsAt`/`endsAt` and would now violate
 * `Schedule_instants_present` if it were ever passed to `createMany`.
 */
export const _schedule = [];
export const schedule: schedulePartialId = [
  {
    id: "clzdwyg2200000cl7cvuhbmaz",
    day: new Date(Date.now()),
    updatedAt: new Date(Date.now()),
    createdAt: new Date(Date.now()),
    scheduleStatus: "AVAILABLE",
    packageId: "clj9r7rku0000356cql29f672",
  },
  {
    id: "clzdwysv900010cl74h41fmex",
    day: new Date(Date.now() + 48 * 60 * 60 * 1000),
    updatedAt: new Date(Date.now()),
    createdAt: new Date(Date.now()),
    scheduleStatus: "AVAILABLE",
    packageId: "clqqxa3wq000208l5enk651jd",
  },
  {
    day: new Date(Date.now() + 24 * 60 * 60 * 1000),
    updatedAt: new Date(Date.now()),
    createdAt: new Date(Date.now()),
    scheduleStatus: "AVAILABLE",
    packageId: "clqqx9xhp000108l5frrkhu8h",
  },
  {
    day: new Date(Date.now() + 64 * 60 * 60 * 1000),
    updatedAt: new Date(Date.now()),
    createdAt: new Date(Date.now()),
    scheduleStatus: "EXCLUSIVE",
    packageId: "clj9r7rku0000356cql29f672",
  },
  {
    id: "clqqxbb7r000708l58m9f3ry2",
    day: new Date(Date.now() + 74 * 60 * 60 * 1000),
    updatedAt: new Date(Date.now()),
    createdAt: new Date(Date.now()),
    scheduleStatus: "EXCLUSIVE",
    packageId: "clqqxbb7r000708l58m9f3ry2",
  },
];
