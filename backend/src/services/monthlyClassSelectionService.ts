import { Prisma } from "@prisma/client";
import { prisma } from "../../prisma/prismaClient";
import type {
  MonthlyClassSelectionRequest,
  MonthlyClassSelectionOption,
} from "../../../shared/schemas/monthlyClassSelection";
import {
  createDatesBetween,
  getJstMonthRange,
  isWeeklyClosedInstant,
  nDaysLater,
  toJstDateKey,
} from "../utils/dateUtils";
import {
  NO_CLASS_EVENT_NAME,
  REBOOKABLE_NO_CLASS_EVENT_NAME,
} from "../utils/commonUtils";
import { getInstructorAvailableSlots } from "./instructorScheduleService";

const MONTHLY_CLASS_COUNT = 2;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

type Tx = Prisma.TransactionClient;
type Occurrence = {
  date: Date;
  recurringClassId: number;
  instructorId: number;
  childrenIds: number[];
};
type MonthlySubscription = Prisma.SubscriptionGetPayload<{
  include: {
    recurringClass: {
      include: { instructor: true; recurringClassAttendance: true };
    };
  };
}>;

const getBounds = (month: string) => {
  const [year, monthNumber] = month.split("-").map(Number);
  return getJstMonthRange(year, monthNumber - 1);
};

export const lockMonthlyClassSubscription = async (
  tx: Tx,
  subscriptionId: number,
) => {
  const key = `monthly-class-selection:${subscriptionId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
};

async function lockOccurrences(tx: Tx, occurrences: Occurrence[]) {
  const keys = occurrences
    .map(
      ({ instructorId, date }) =>
        `instructor:${instructorId}:${date.toISOString()}`,
    )
    .sort();
  for (const key of new Set(keys)) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  }
}

async function getSubscription(tx: Tx, subscriptionId: number) {
  return tx.subscription.findFirst({
    where: { id: subscriptionId, plan: { twiceMonthly: true } },
    include: {
      recurringClass: {
        include: {
          instructor: true,
          recurringClassAttendance: { include: { children: true } },
        },
      },
    },
  });
}

function getRecurringClassRoots(subscription: MonthlySubscription) {
  return subscription.recurringClass.filter(
    (version) => !version.previousRecurringClassId,
  );
}

function getRecurringClassVersions(
  subscription: MonthlySubscription,
  rootId: number,
) {
  const nextByPrevious = new Map(
    subscription.recurringClass.map((version) => [
      version.previousRecurringClassId,
      version,
    ]),
  );
  const versions = [];
  let version = getRecurringClassRoots(subscription).find(
    ({ id }) => id === rootId,
  );
  while (version) {
    versions.push(version);
    version = nextByPrevious.get(version.id);
  }
  return versions;
}

function getOccurrences(
  subscription: MonthlySubscription,
  month: string,
  rootId: number,
) {
  const { start, end } = getBounds(month);
  const windowStart = Math.max(start.getTime(), subscription.startAt.getTime());
  const windowEnd = Math.min(
    end.getTime(),
    subscription.endAt?.getTime() ?? Infinity,
  );

  return getRecurringClassVersions(subscription, rootId)
    .flatMap((version): Occurrence[] => {
      if (!version.startAt || !version.instructorId) return [];
      const from = version.startAt.getTime();
      const first = new Date(
        from + Math.max(0, Math.ceil((windowStart - from) / WEEK_MS)) * WEEK_MS,
      );
      const until = new Date(
        Math.min(windowEnd, version.endAt?.getTime() ?? Infinity),
      );
      const instructorId = version.instructorId;

      return createDatesBetween(first, until)
        .filter((date) => !isWeeklyClosedInstant(date))
        .map((date) => ({
          date,
          recurringClassId: version.id,
          instructorId,
          childrenIds: version.recurringClassAttendance.map(
            (a) => a.childrenId,
          ),
        }));
    })
    .sort((a, b) => a.date.getTime() - b.date.getTime());
}

async function getAvailableOccurrences(
  tx: Tx,
  month: string,
  occurrences: Occurrence[],
  now: Date,
) {
  if (!occurrences.length) return [];
  const { start, end } = getBounds(month);
  const from = toJstDateKey(start);
  const through = toJstDateKey(end);
  const instructorIds = [...new Set(occurrences.map((o) => o.instructorId))];
  const [closures, conflicts, slots] = await Promise.all([
    tx.schedule.findMany({
      where: {
        date: { gte: new Date(from), lt: new Date(through) },
        event: {
          name: { in: [NO_CLASS_EVENT_NAME, REBOOKABLE_NO_CLASS_EVENT_NAME] },
        },
      },
      select: { date: true },
    }),
    tx.class.findMany({
      where: {
        instructorId: { in: instructorIds },
        dateTime: { in: occurrences.map(({ date }) => date) },
        OR: [
          { status: { in: ["completed", "rebooked"] } },
          {
            status: { in: ["reservedMonthly", "booked"] },
            OR: [
              { recurringClassId: null },
              {
                recurringClassId: {
                  notIn: occurrences.map(
                    ({ recurringClassId }) => recurringClassId,
                  ),
                },
              },
            ],
          },
        ],
      },
      select: { dateTime: true, instructorId: true },
    }),
    Promise.all(
      instructorIds.map(async (id) => ({
        id,
        slots: await getInstructorAvailableSlots(
          id,
          from,
          through,
          "Asia/Tokyo",
          false,
          false,
          tx,
        ),
      })),
    ),
  ]);

  const closureDates = new Set(
    closures.map(({ date }) => date.toISOString().slice(0, 10)),
  );
  const conflictingSlots = new Set(
    conflicts.map(
      ({ instructorId, dateTime }) =>
        `${instructorId}:${dateTime?.toISOString()}`,
    ),
  );
  const availableSlots = new Set(
    slots.flatMap(({ id, slots }) =>
      slots.map(({ dateTime }) => `${id}:${dateTime}`),
    ),
  );
  return occurrences.filter(({ date, instructorId }) => {
    const key = `${instructorId}:${date.toISOString()}`;
    return (
      date > now &&
      availableSlots.has(key) &&
      !closureDates.has(toJstDateKey(date)) &&
      !conflictingSlots.has(key)
    );
  });
}

function getShortageOccurrences(
  occurrences: Occurrence[],
  candidates: Occurrence[],
) {
  const needed =
    Math.min(MONTHLY_CLASS_COUNT, occurrences.length) - candidates.length;
  if (needed <= 0) return [];
  const available = new Set(candidates.map(({ date }) => date.toISOString()));
  return occurrences
    .filter(({ date }) => !available.has(date.toISOString()))
    .slice(-needed);
}

function classData(
  subscription: MonthlySubscription,
  occurrence: Occurrence,
  status: "reservedMonthly" | "booked" | "canceledByAdmin",
  now: Date,
): Prisma.ClassUncheckedCreateInput {
  return {
    subscriptionId: subscription.id,
    customerId: subscription.customerId,
    recurringClassId: occurrence.recurringClassId,
    instructorId: occurrence.instructorId,
    dateTime: occurrence.date,
    status,
    canceledAt: status === "canceledByAdmin" ? now : null,
    rebookableUntil:
      status === "reservedMonthly" ? null : nDaysLater(180, occurrence.date),
    classCode: `${occurrence.recurringClassId}-${occurrence.date.getTime()}`,
    updatedAt: now,
    classAttendance: {
      createMany: {
        data: occurrence.childrenIds.map((childrenId) => ({ childrenId })),
      },
    },
  };
}

export async function reserveMonthlyClasses(
  tx: Tx,
  subscriptionId: number,
  month: string,
  now = new Date(),
) {
  const { start, end } = getBounds(month);
  if (end <= now) return;
  await lockMonthlyClassSubscription(tx, subscriptionId);
  const subscription = await getSubscription(tx, subscriptionId);
  if (!subscription) return;
  const roots = getRecurringClassRoots(subscription);
  const confirmed = await tx.monthlyClassSelection.findMany({
    where: { subscriptionId, month: start },
    select: { recurringClassId: true },
  });
  const confirmedIds = new Set(
    confirmed.map(({ recurringClassId }) => recurringClassId),
  );
  const occurrencesByRoot = roots
    .filter(({ id }) => !confirmedIds.has(id))
    .map(({ id }) => getOccurrences(subscription, month, id));
  await lockOccurrences(tx, occurrencesByRoot.flat());
  for (const occurrences of occurrencesByRoot) {
    await ensureReservations(tx, subscription, occurrences, month, now);
  }
}

async function ensureReservations(
  tx: Tx,
  subscription: MonthlySubscription,
  occurrences: Occurrence[],
  month: string,
  now: Date,
) {
  if (!occurrences.length) return;
  const { start, end } = getBounds(month);
  const dates = await getAvailableOccurrences(tx, month, occurrences, now);
  const reservations = await tx.class.findMany({
    where: {
      recurringClassId: { in: occurrences.map((o) => o.recurringClassId) },
      dateTime: { gte: start, lt: end },
    },
    select: { id: true, recurringClassId: true, dateTime: true, status: true },
  });
  const reservationKey = (recurringClassId: number | null, date: Date | null) =>
    `${recurringClassId}:${date?.toISOString()}`;
  const eligibleKeys = new Set(
    dates.map(({ recurringClassId, date }) =>
      reservationKey(recurringClassId, date),
    ),
  );
  const staleIds = reservations
    .filter(
      ({ recurringClassId, dateTime, status }) =>
        status === "reservedMonthly" &&
        !eligibleKeys.has(reservationKey(recurringClassId, dateTime)),
    )
    .map(({ id }) => id);
  if (staleIds.length) {
    await tx.class.deleteMany({ where: { id: { in: staleIds } } });
  }
  const savedKeys = new Set(
    reservations.map(({ recurringClassId, dateTime }) =>
      reservationKey(recurringClassId, dateTime),
    ),
  );
  for (const occurrence of dates) {
    if (
      !savedKeys.has(
        reservationKey(occurrence.recurringClassId, occurrence.date),
      )
    ) {
      await tx.class.create({
        data: classData(subscription, occurrence, "reservedMonthly", now),
      });
    }
  }
}

export function getMonthlySelectionMonths(now: Date) {
  const current = toJstDateKey(now).slice(0, 7);
  const { end } = getBounds(current);
  return [current, toJstDateKey(end).slice(0, 7)];
}

export class MonthlyClassSelectionError extends Error {
  constructor(
    public readonly status: 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

async function getMonthlySubscriptions(customerId: number, months: string[]) {
  return prisma.subscription.findMany({
    where: {
      customerId,
      plan: { twiceMonthly: true },
      startAt: { lt: getBounds(months[1]).end },
      OR: [{ endAt: null }, { endAt: { gt: getBounds(months[0]).start } }],
    },
    include: {
      recurringClass: {
        include: {
          instructor: true,
          recurringClassAttendance: { include: { children: true } },
        },
      },
      monthlySelections: {
        where: { month: { in: months.map((month) => getBounds(month).start) } },
      },
    },
  });
}

export async function hasMonthlyClassSelections(
  customerId: number,
  now = new Date(),
) {
  const months = getMonthlySelectionMonths(now);
  const subscriptions = await getMonthlySubscriptions(customerId, months);
  return subscriptions.some((subscription) =>
    getRecurringClassRoots(subscription).some((root) =>
      months.some(
        (month) =>
          getOccurrences(subscription, month, root.id).length > 0 ||
          subscription.monthlySelections.some(
            (record) =>
              record.recurringClassId === root.id &&
              record.month.getTime() === getBounds(month).start.getTime(),
          ),
      ),
    ),
  );
}

export async function listMonthlyClassSelections(
  customerId: number,
  now = new Date(),
): Promise<MonthlyClassSelectionOption[]> {
  const months = getMonthlySelectionMonths(now);
  const subscriptions = await getMonthlySubscriptions(customerId, months);
  const results = await Promise.all(
    subscriptions.flatMap((subscription) =>
      getRecurringClassRoots(subscription).flatMap((root) =>
        months.map(async (month) => {
          const occurrences = getOccurrences(subscription, month, root.id);
          const selection = subscription.monthlySelections.find(
            (record) =>
              record.recurringClassId === root.id &&
              record.month.getTime() === getBounds(month).start.getTime(),
          );
          if (!occurrences.length && !selection) return null;
          const candidates = selection
            ? []
            : await getAvailableOccurrences(prisma, month, occurrences, now);
          const matchingVersions = subscription.recurringClass.filter(
            (version) =>
              version.id === root.id ||
              occurrences.some((o) => o.recurringClassId === version.id),
          );
          const instructorNames = [
            ...new Set(
              matchingVersions
                .map(
                  (version) =>
                    version.instructor?.nickname || version.instructor?.name,
                )
                .filter((name): name is string => Boolean(name)),
            ),
          ];
          return {
            subscriptionId: subscription.id,
            recurringClassId: root.id,
            month,
            instructorNames,
            childrenNames: [
              ...new Set(
                matchingVersions.flatMap((version) =>
                  version.recurringClassAttendance
                    .filter(
                      ({ children }) => children.customerId === customerId,
                    )
                    .map(({ children }) => children.name),
                ),
              ),
            ],
            candidates: candidates.map(({ date }) => date.toISOString()),
            requiredCount: selection
              ? selection.selectedDates.length + selection.shortageDates.length
              : Math.min(MONTHLY_CLASS_COUNT, occurrences.length),
            selectedDates:
              selection?.selectedDates.map((date) => date.toISOString()) ?? [],
            shortageDates: selection
              ? selection.shortageDates.map((date) => date.toISOString())
              : getShortageOccurrences(occurrences, candidates).map(
                  ({ date }) => date.toISOString(),
                ),
            confirmed: Boolean(selection),
          };
        }),
      ),
    ),
  );
  return results
    .filter((result): result is MonthlyClassSelectionOption => result !== null)
    .sort(
      (a, b) =>
        a.month.localeCompare(b.month) ||
        a.recurringClassId - b.recurringClassId,
    );
}

export async function confirmMonthlyClassSelection(
  request: MonthlyClassSelectionRequest,
  adminId: number,
  now = new Date(),
) {
  const { customerId, subscriptionId, recurringClassId, month, selectedDates } =
    request;
  if (!getMonthlySelectionMonths(now).includes(month)) {
    throw new MonthlyClassSelectionError(409, "month_unavailable");
  }

  return prisma.$transaction(async (tx) => {
    await lockMonthlyClassSubscription(tx, subscriptionId);
    const subscription = await getSubscription(tx, subscriptionId);
    if (
      !subscription ||
      subscription.customerId !== customerId ||
      !getRecurringClassRoots(subscription).some(
        ({ id }) => id === recurringClassId,
      )
    ) {
      throw new MonthlyClassSelectionError(
        404,
        "monthly_subscription_not_found",
      );
    }
    const { start, end } = getBounds(month);
    const where = {
      recurringClassId_month: { recurringClassId, month: start },
    };
    const confirmed = await tx.monthlyClassSelection.findUnique({ where });
    const dates = [...selectedDates].sort();
    if (confirmed) {
      if (
        JSON.stringify(
          confirmed.selectedDates.map((date) => date.toISOString()),
        ) === JSON.stringify(dates)
      )
        return confirmed;
      throw new MonthlyClassSelectionError(409, "already_confirmed");
    }

    const occurrences = getOccurrences(subscription, month, recurringClassId);
    if (!occurrences.length) {
      throw new MonthlyClassSelectionError(409, "no_regular_slot");
    }
    await lockOccurrences(tx, occurrences);
    const candidates = await getAvailableOccurrences(
      tx,
      month,
      occurrences,
      now,
    );
    const selected = candidates.filter(({ date }) =>
      dates.includes(date.toISOString()),
    );
    const requiredCount = Math.min(MONTHLY_CLASS_COUNT, occurrences.length);
    if (
      selected.length !== dates.length ||
      selected.length !== Math.min(requiredCount, candidates.length)
    ) {
      throw new MonthlyClassSelectionError(409, "monthly_candidates_changed");
    }
    const shortage = getShortageOccurrences(occurrences, candidates);
    const saved = await tx.class.findMany({
      where: {
        subscriptionId,
        dateTime: { gte: start, lt: end },
        recurringClassId: { in: occurrences.map((o) => o.recurringClassId) },
      },
    });

    for (const [list, status] of [
      [selected, "booked"],
      [shortage, "canceledByAdmin"],
    ] as const) {
      for (const occurrence of list) {
        const existing = saved.find(
          (item) =>
            item.recurringClassId === occurrence.recurringClassId &&
            item.dateTime?.getTime() === occurrence.date.getTime(),
        );
        if (
          existing?.status === "reservedMonthly" ||
          (existing?.status === "booked" && status === "canceledByAdmin")
        ) {
          await tx.class.update({
            where: { id: existing.id },
            data: {
              status,
              canceledAt: status === "canceledByAdmin" ? now : null,
              rebookableUntil: nDaysLater(180, occurrence.date),
              updatedAt: now,
            },
          });
        } else if (!existing) {
          await tx.class.create({
            data: classData(subscription, occurrence, status, now),
          });
        } else if (status === "booked" && existing.status !== "booked") {
          throw new MonthlyClassSelectionError(
            409,
            "monthly_candidates_changed",
          );
        }
      }
    }

    await tx.class.deleteMany({
      where: {
        subscriptionId,
        recurringClassId: { in: occurrences.map((o) => o.recurringClassId) },
        status: "reservedMonthly",
        dateTime: { gte: start, lt: end },
      },
    });
    return tx.monthlyClassSelection.create({
      data: {
        subscriptionId,
        recurringClassId,
        month: start,
        selectedDates: selected.map(({ date }) => date),
        shortageDates: shortage.map(({ date }) => date),
        confirmedBy: adminId,
      },
    });
  });
}
