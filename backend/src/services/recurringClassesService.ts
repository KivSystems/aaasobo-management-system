import { isWeeklyClosedWeekday } from "../../../shared/utils/businessCalendar";
import { ClassChangeActor } from "../../../shared/schemas/classChangeHistory";
import { recordClassChange } from "./classChangeHistoryService";
import { loadRecurringClassConflictChecker } from "./recurringClassConflictService";
import {
  getProgramOccurrences,
  weeklySlotLockKey,
} from "./programScheduleOccurrences";
import { createHash } from "node:crypto";
import { loadCalendarClasses } from "./schedulePreviewService";
import type { SchedulePreview } from "../../../shared/schemas/schedulePreview";
import { prisma } from "../../prisma/prismaClient";
import { Prisma, RecurringClass, Class } from "@prisma/client";
import {
  getJstDateAtUtcMidnight,
  isWeeklyClosedInstant,
  toJstDateKey,
  JAPAN_TIME_DIFF,
  nDaysLater,
  nHoursBefore,
} from "../utils/dateUtils";
import {
  NO_CLASS_EVENT_NAME,
  REBOOKABLE_NO_CLASS_EVENT_NAME,
} from "../utils/commonUtils";
import {
  getMonthlySelectionMonths,
  lockMonthlyClassSubscription,
  reserveMonthlyClasses,
} from "./monthlyClassSelectionService";
import { getSchedulesByEventNameAndDate } from "./scheduleService";

interface CreateRegularClassParams {
  instructorId: number;
  weekday: number;
  startTime: string;
  customerId: number;
  childrenIds: number[];
  subscriptionId: number;
  startDate: string;
  timezone: string;
}

interface UpdateRegularClassParams
  extends Omit<CreateRegularClassParams, "subscriptionId"> {
  recurringClassId: number;
  previewToken?: string;
}

export const createRegularClass = async (params: CreateRegularClassParams) => {
  return await prisma.$transaction(async (tx) => {
    return await createRecurringClass(tx, params);
  });
};

// Simple recurring class creation for subscription setup
export const createNewRecurringClass = async (
  tx: Prisma.TransactionClient,
  subscriptionId: number,
) => {
  return await tx.recurringClass.create({
    data: {
      subscriptionId: subscriptionId,
    },
  });
};

function timeStringToDate(timeString: string): Date {
  const timeMatch = timeString.match(/^(\d{1,2}):(\d{2})$/);
  if (timeMatch) {
    const [, hours, minutes] = timeMatch;
    return new Date(`1970-01-01T${hours.padStart(2, "0")}:${minutes}:00.000Z`);
  }
  throw new Error(`Invalid time format: "${timeString}". Use "HH:MM" format.`);
}

function getNextWeekdayOccurrence(
  startDate: Date,
  targetWeekday: number,
  time: string,
): Date {
  const [hours, minutes] = time.split(":").map(Number);

  const result = new Date(startDate);

  const currentWeekday = result.getUTCDay();
  const daysUntilTarget = (targetWeekday - currentWeekday + 7) % 7;
  result.setUTCDate(result.getUTCDate() + daysUntilTarget);

  result.setUTCHours(hours - JAPAN_TIME_DIFF, minutes, 0, 0);

  return result;
}

async function getRecurringSlotConflict(
  tx: Prisma.TransactionClient,
  instructorId: number,
  weekday: number,
  startTime: string,
  startDate: Date,
  excludeId = -1,
): Promise<"regular" | "program" | null> {
  const hasConflict = await loadRecurringClassConflictChecker(
    tx,
    instructorId,
    startDate,
  );
  return hasConflict(weekday, startTime, startDate, excludeId);
}

function createWeeklyDates(start: Date, end: Date): Date[] {
  const dates = [];
  const current = new Date(start);

  while (current < end) {
    dates.push(new Date(current));
    current.setUTCDate(current.getUTCDate() + 7); // Weekly recurrence
  }

  return dates;
}

function getRecurringClassTerminationCutoff(endDate: Date): Date {
  return nHoursBefore(
    JAPAN_TIME_DIFF,
    new Date(
      Date.UTC(
        endDate.getUTCFullYear(),
        endDate.getUTCMonth(),
        endDate.getUTCDate(),
      ),
    ),
  );
}

async function getConfirmedMonthlyDates(
  tx: Prisma.TransactionClient,
  subscriptionId: number,
) {
  const records = await tx.monthlyClassSelection.findMany({
    where: { subscriptionId },
    select: { selectedDates: true, shortageDates: true },
  });
  return records.flatMap(({ selectedDates, shortageDates }) => [
    ...selectedDates,
    ...shortageDates,
  ]);
}

export async function terminateRecurringClass(
  tx: Prisma.TransactionClient,
  recurringClassId: number,
  endDate: Date,
  deletionCutoff = getRecurringClassTerminationCutoff(endDate),
  preserveConfirmedMonthlyClasses = false,
  preserveGroupExceptions = false,
): Promise<RecurringClass> {
  const existing = await tx.recurringClass.findUniqueOrThrow({
    where: { id: recurringClassId },
  });
  if (existing.subscriptionId) {
    await lockMonthlyClassSubscription(tx, existing.subscriptionId);
  }
  const terminatedRecurringClass = await tx.recurringClass.update({
    where: { id: recurringClassId },
    data: {
      endAt:
        existing.endAt && existing.endAt < endDate ? existing.endAt : endDate,
    },
  });

  const preservedDates =
    preserveConfirmedMonthlyClasses && existing.subscriptionId
      ? await getConfirmedMonthlyDates(tx, existing.subscriptionId)
      : [];

  // Keep already confirmed monthly bookings and their cancellation records on the old slot.
  await tx.class.deleteMany({
    where: {
      recurringClassId,
      ...(preserveGroupExceptions ? { status: "booked" } : {}),
      dateTime: {
        gte: deletionCutoff,
        notIn: preservedDates,
      },
    },
  });
  // ClassAttendance records will be cascade deleted automatically

  return terminatedRecurringClass;
}

async function findAvailableInstructorSlot(
  tx: Prisma.TransactionClient,
  instructorId: number,
  weekday: number,
  startTime: string,
  effectiveDate: Date,
) {
  if (isWeeklyClosedWeekday(weekday)) return null;
  return await tx.instructorSlot.findFirst({
    where: {
      weekday,
      startTime: timeStringToDate(startTime),
      schedule: {
        instructorId,
        effectiveFrom: { lte: effectiveDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: effectiveDate } }],
      },
    },
    include: {
      schedule: true,
    },
  });
}

function getClassGenerationEnd(
  firstOccurrence: Date,
  existingDates: Date[] = [],
): Date {
  const end = new Date(firstOccurrence);
  end.setMonth(end.getMonth() + 3);
  for (const date of existingDates) {
    const throughExistingWeek = nDaysLater(7, date);
    if (throughExistingWeek > end) end.setTime(throughExistingWeek.getTime());
  }
  return end;
}

async function createRecurringClass(
  tx: Prisma.TransactionClient,
  params: CreateRegularClassParams,
  generationEnd?: Date,
  previousRecurringClassId?: number,
  isGroup = false,
): Promise<{ recurringClass: RecurringClass; createdClasses: Class[] }> {
  const {
    instructorId,
    weekday,
    startTime,
    customerId,
    childrenIds,
    subscriptionId,
    startDate,
    timezone,
  } = params;

  if (timezone !== "Asia/Tokyo") {
    throw new Error("Only Asia/Tokyo timezone is supported");
  }

  const subscription = await tx.subscription.findUnique({
    where: { id: subscriptionId },
    include: { plan: true },
  });
  if (!subscription || subscription.customerId !== customerId)
    throw new Error("Regular class not found");
  if (subscription.endAt)
    throw new Error("Subscription no longer accepts regular classes");

  const startDateObj = new Date(startDate);

  // Check if instructor is available
  const availableSlot = await findAvailableInstructorSlot(
    tx,
    instructorId,
    weekday,
    startTime,
    startDateObj,
  );

  if (!availableSlot) {
    throw new Error("Instructor is not available at the requested time slot");
  }

  // Calculate first occurrence for startAt
  const firstOccurrence = getNextWeekdayOccurrence(
    startDateObj,
    weekday,
    startTime,
  );
  if (firstOccurrence < subscription.startAt)
    throw new Error("Regular class cannot start before subscription");

  // Serialize new weekly reservations with admin program registration for this slot.
  const weeklyKey = weeklySlotLockKey(instructorId, weekday, startTime);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${weeklyKey}))`;

  // Check for conflicting regular classes and all future dated program slots.
  const hasConflict = await getRecurringSlotConflict(
    tx,
    instructorId,
    weekday,
    startTime,
    firstOccurrence,
  );

  if (hasConflict === "program") {
    throw new Error("Instructor is not available at the requested time slot");
  }
  if (hasConflict) {
    throw new Error("Regular class already exists at this time slot");
  }

  const recurringClass = await tx.recurringClass.create({
    data: {
      instructorId,
      subscriptionId,
      startAt: firstOccurrence,
      endAt: null,
      previousRecurringClassId,
      isGroup,
    },
  });

  await tx.recurringClassAttendance.createMany({
    data: childrenIds.map((childId) => ({
      recurringClassId: recurringClass.id,
      childrenId: childId,
    })),
  });

  if (subscription.plan.twiceMonthly) {
    for (const month of getMonthlySelectionMonths(new Date())) {
      await reserveMonthlyClasses(tx, subscription.id, month);
    }
    return { recurringClass, createdClasses: [] };
  }

  const endDate = generationEnd ?? getClassGenerationEnd(firstOccurrence);

  const createdClasses = await createClassesUntil(tx, recurringClass, endDate, {
    customerId,
    childrenIds,
  });

  return { recurringClass, createdClasses };
}

async function createClassesUntil(
  tx: Prisma.TransactionClient,
  recurringClass: RecurringClass,
  endDate: Date,
  classParams: { customerId: number; childrenIds: number[] },
): Promise<Class[]> {
  // Generate all dates for the period
  if (!recurringClass.startAt) {
    throw new Error("RecurringClass startAt cannot be null");
  }
  // Create all classes initially with "booked" status
  if (!recurringClass.instructorId) {
    throw new Error("RecurringClass instructorId cannot be null");
  }

  const planned = await planClassDates(
    tx,
    recurringClass.instructorId,
    recurringClass.startAt,
    endDate,
  );
  if (planned.length === 0) return [];
  const createdClasses = await tx.class.createManyAndReturn({
    data: planned.map((slot, index) => ({
      instructorId: recurringClass.instructorId!,
      isGroup: recurringClass.isGroup,
      customerId: classParams.customerId,
      recurringClassId: recurringClass.id,
      subscriptionId: recurringClass.subscriptionId,
      dateTime: slot.dateTime,
      status: slot.status,
      canceledAt: slot.status === "booked" ? null : new Date(),
      rebookableUntil: nDaysLater(180, slot.dateTime),
      updatedAt: new Date(),
      classCode: `${recurringClass.id}-${index}`,
    })),
  });
  await tx.classAttendance.createMany({
    data: createdClasses.flatMap((c) =>
      classParams.childrenIds.map((childrenId) => ({
        classId: c.id,
        childrenId,
      })),
    ),
  });

  return createdClasses;
}

async function filterNoClassDates(
  tx: Prisma.TransactionClient,
  dates: Date[],
): Promise<Date[]> {
  dates = dates.filter((date) => !isWeeklyClosedInstant(date));
  if (dates.length === 0) {
    return dates;
  }

  const noClassDates = await getSchedulesByEventNameAndDate(
    NO_CLASS_EVENT_NAME,
    new Date(toJstDateKey(dates[0])),
    nDaysLater(1, new Date(toJstDateKey(dates[dates.length - 1]))),
    tx,
  );
  const noClassDateKeys = new Set(
    noClassDates.map((schedule) => schedule.date.toISOString().slice(0, 10)),
  );

  return dates.filter((date) => !noClassDateKeys.has(toJstDateKey(date)));
}

async function planClassDates(
  tx: Prisma.TransactionClient,
  instructorId: number,
  start: Date,
  end: Date,
  removedIds: number[] = [],
) {
  const dates = await filterNoClassDates(tx, createWeeklyDates(start, end));
  if (!dates.length) return [];
  const [conflicts, absences, programSlots, closures] = await Promise.all([
    tx.class.findMany({
      where: {
        instructorId,
        dateTime: { in: dates },
        status: { in: ["booked", "rebooked", "completed", "reservedMonthly"] },
        id: { notIn: removedIds },
      },
    }),
    tx.instructorAbsence.findMany({
      where: { instructorId, absentAt: { in: dates } },
    }),
    getProgramOccurrences(
      tx,
      dates[0],
      new Date(dates[dates.length - 1].getTime() + 1),
      [instructorId],
    ),
    getSchedulesByEventNameAndDate(
      REBOOKABLE_NO_CLASS_EVENT_NAME,
      new Date(toJstDateKey(dates[0])),
      nDaysLater(1, new Date(toJstDateKey(dates[dates.length - 1]))),
      tx,
    ),
  ]);
  if (
    programSlots.some((slot) =>
      dates.some((date) => date.getTime() === slot.dateTime.getTime()),
    )
  ) {
    throw new Error("Instructor is not available at the requested time slot");
  }
  return dates.map((dateTime) => ({
    dateTime,
    status:
      conflicts.some((c) => c.dateTime?.getTime() === dateTime.getTime()) ||
      absences.some((a) => a.absentAt.getTime() === dateTime.getTime())
        ? ("canceledByInstructor" as const)
        : closures.some(
              (c) =>
                c.date.toISOString().slice(0, 10) === toJstDateKey(dateTime),
            )
          ? ("canceledByAdmin" as const)
          : ("booked" as const),
  }));
}

export const getRegularClassById = async (recurringClassId: number) => {
  try {
    const recurringClass = await prisma.recurringClass.findUnique({
      where: { id: recurringClassId },
      include: {
        instructor: { omit: { password: true } },
        subscription: true,
        recurringClassAttendance: {
          include: {
            children: true,
          },
        },
        classes: {
          orderBy: { dateTime: "asc" },
          take: 1, // Just get the first class to derive schedule info
        },
      },
    });

    if (!recurringClass) {
      throw new Error("Recurring class not found");
    }

    return recurringClass;
  } catch (error) {
    console.error("Error getting recurring class by ID:", error);
    throw error;
  }
};

function regularClassSubscriptionScope(
  subscriptionId: number,
  customerId?: number,
): Prisma.RecurringClassWhereInput {
  return customerId === undefined
    ? { subscriptionId }
    : {
        OR: [
          { subscriptionId },
          {
            isGroup: true,
            recurringClassAttendance: { some: { children: { customerId } } },
            subscription: { customerId: { not: customerId } },
          },
        ],
      };
}

export const getRegularClassesBySubscriptionId = async (
  subscriptionId: number,
  status?: "active" | "history",
  customerId?: number,
) => {
  const whereCondition = {
    ...regularClassSubscriptionScope(subscriptionId, customerId),
    instructorId: { not: null },
    startAt: { not: null },
    ...(status === "active" && { endAt: null }),
    ...(status === "history" && { endAt: { not: null } }),
  };

  const recurringClasses = await prisma.recurringClass.findMany({
    where: whereCondition,
    include: {
      instructor: { omit: { password: true } },
      subscription: { select: { customerId: true } },
      recurringClassAttendance: { include: { children: true } },
    },
    orderBy: [{ startAt: "asc" }, { endAt: "asc" }],
  });

  const groupHouseholds = new Set(
    recurringClasses
      .filter((series) => series.isGroup && !series.endAt)
      .flatMap((series) =>
        series.recurringClassAttendance.map(
          ({ children }) => children.customerId,
        ),
      ),
  );
  const groupChildren =
    customerId !== undefined && groupHouseholds.size
      ? await prisma.child.findMany({
          where: { customerId: { in: [...groupHouseholds] } },
          select: {
            id: true,
            name: true,
            customerId: true,
            customer: { select: { name: true } },
          },
          orderBy: { id: "asc" },
        })
      : [];

  return recurringClasses.map((recurringClass) => {
    const {
      id,
      startAt,
      instructorId,
      instructor,
      recurringClassAttendance: attendees,
      endAt,
    } = recurringClass;

    const recurringClassAttendance = attendees.filter(
      ({ children }) =>
        children.customerId ===
        (customerId ?? recurringClass.subscription?.customerId),
    );
    const childrenIds = recurringClassAttendance.map(
      (attendance) => attendance.childrenId,
    );

    const groupSelection =
      recurringClass.isGroup && !endAt && customerId !== undefined
        ? {
            selectedChildIds: attendees.map(({ childrenId }) => childrenId),
            households: [
              ...new Set(attendees.map(({ children }) => children.customerId)),
            ].map((id) => {
              const children = groupChildren.filter(
                (child) => child.customerId === id,
              );
              return {
                id,
                name: children[0]?.customer.name ?? "",
                children: children.map(({ id, name }) => ({ id, name })),
              };
            }),
          }
        : undefined;

    const displayEndAt = endAt && new Date(endAt);
    displayEndAt?.setDate(displayEndAt.getDate() - 1);

    return {
      id,
      isGroup: recurringClass.isGroup,
      groupSelection,
      dateTime: startAt,
      instructorId,
      instructor,
      childrenIds,
      recurringClassAttendance,
      endAt: displayEndAt ? displayEndAt : null,
    };
  });
};

export const getRecurringClassesHistoryCountBySubscriptionId = async (
  subscriptionId: number,
  customerId?: number,
) => {
  return prisma.recurringClass.count({
    where: {
      ...regularClassSubscriptionScope(subscriptionId, customerId),
      instructorId: { not: null },
      startAt: { not: null },
      endAt: { not: null },
    },
  });
};

async function prepareRegularClassChange(
  tx: Prisma.TransactionClient,
  params: UpdateRegularClassParams,
) {
  const {
    recurringClassId,
    instructorId,
    weekday,
    startTime,
    startDate,
    timezone,
    customerId,
    childrenIds,
  } = params;
  if (timezone !== "Asia/Tokyo")
    throw new Error("Only Asia/Tokyo timezone is supported");
  const existing = await tx.recurringClass.findUnique({
    where: { id: recurringClassId },
    include: {
      subscription: { include: { plan: true } },
      recurringClassAttendance: { include: { children: true } },
    },
  });
  const ownAttendees =
    existing?.recurringClassAttendance.filter(
      ({ children }) => children.customerId === customerId,
    ) ?? [];
  if (
    !existing?.subscription ||
    (existing.isGroup
      ? ownAttendees.length === 0
      : existing.subscription.customerId !== customerId)
  ) {
    throw new Error("Regular class not found");
  }
  if (existing.subscription.endAt)
    throw new Error("Subscription no longer accepts regular classes");
  if (existing.endAt) throw new Error("Regular class not found");
  const participatingCustomerIds = existing.isGroup
    ? [
        ...new Set(
          existing.recurringClassAttendance.map(
            ({ children }) => children.customerId,
          ),
        ),
      ]
    : [customerId];
  const children = await tx.child.findMany({
    where: {
      id: { in: childrenIds },
      customerId: { in: participatingCustomerIds },
    },
    orderBy: { id: "asc" },
  });
  if (!children.length || children.length !== new Set(childrenIds).size)
    throw new Error("Regular class not found");
  if (
    existing.isGroup &&
    new Set(children.map((child) => child.customerId)).size !==
      participatingCustomerIds.length
  )
    throw new Error(
      "Select at least one child from each participating household",
    );
  const visibleChildren = children.filter(
    (child) => child.customerId === customerId,
  );
  const startDateObj = new Date(startDate);
  if (
    !Number.isFinite(startDateObj.getTime()) ||
    startDateObj < nDaysLater(7, getJstDateAtUtcMidnight())
  )
    throw new Error("Start date must be at least one week from today");
  const firstOccurrence = getNextWeekdayOccurrence(
    startDateObj,
    weekday,
    startTime,
  );
  if (firstOccurrence < existing.subscription.startAt)
    throw new Error("Regular class cannot start before subscription");
  if (existing.startAt) {
    const existingJstDate = new Date(
      existing.startAt.getTime() + JAPAN_TIME_DIFF * 60 * 60 * 1000,
    );
    if (firstOccurrence < getRecurringClassTerminationCutoff(existingJstDate))
      throw new Error("Regular class change cannot precede its start date");
  }
  if (
    !(await findAvailableInstructorSlot(
      tx,
      instructorId,
      weekday,
      startTime,
      startDateObj,
    ))
  )
    throw new Error("Instructor is not available at the requested time slot");
  const slotConflict = await getRecurringSlotConflict(
    tx,
    instructorId,
    weekday,
    startTime,
    firstOccurrence,
    recurringClassId,
  );
  if (slotConflict === "program")
    throw new Error("Instructor is not available at the requested time slot");
  if (slotConflict)
    throw new Error("Regular class already exists at this time slot");
  const { rows, events } = await loadCalendarClasses(tx, customerId);
  const cutoff = getRecurringClassTerminationCutoff(
    getJstDateAtUtcMidnight(firstOccurrence),
  );
  const twiceMonthly = existing.subscription.plan.twiceMonthly;
  const preservedDates = twiceMonthly
    ? await getConfirmedMonthlyDates(tx, existing.subscription.id)
    : [];
  const removedClasses = rows.filter(
    (c) =>
      c.recurringClassId === recurringClassId &&
      (!existing.isGroup || c.status === "booked") &&
      c.dateTime! >= cutoff &&
      !preservedDates.some((date) => date.getTime() === c.dateTime?.getTime()),
  );
  const removedIds = removedClasses.map((c) => c.id);
  const end = getClassGenerationEnd(
    firstOccurrence,
    removedClasses.map((c) => c.dateTime!),
  );
  const planned = twiceMonthly
    ? []
    : await planClassDates(tx, instructorId, firstOccurrence, end, removedIds);
  const instructor = await tx.instructor.findUniqueOrThrow({
    where: { id: instructorId },
  });
  const calendar: SchedulePreview = {
    before: events,
    after: [
      ...events.filter((c) => !removedIds.includes(Number(c.id))),
      ...planned.map((c) => ({
        id: `new:${c.dateTime.toISOString()}`,
        dateTime: c.dateTime.toISOString(),
        instructorId,
        childrenIds: visibleChildren.map((c) => c.id),
        instructorName: instructor.nickname,
        instructorIcon: instructor.icon,
        childrenNames: visibleChildren.map((c) => c.name),
        regularStartAt: firstOccurrence.toISOString(),
        status: c.status,
      })),
    ],
  };
  const input = {
    recurringClassId,
    instructorId,
    weekday,
    startTime,
    startDate,
    timezone,
    customerId,
    childrenIds: [...childrenIds].sort((a, b) => a - b),
  };
  const previewToken = createHash("sha256")
    .update(JSON.stringify({ input, calendar, endAt: existing.endAt }))
    .digest("hex");
  return {
    existing,
    subscriptionId: existing.subscription.id,
    firstOccurrence,
    generationEnd: end,
    deletionCutoff: cutoff,
    calendar,
    previewToken,
  };
}

async function serializableTransaction<T>(
  action: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(action, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error) {
      const conflict =
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2034") ||
        (error instanceof Error &&
          error.name === "DriverAdapterError" &&
          typeof error.cause === "object" &&
          error.cause !== null &&
          "kind" in error.cause &&
          error.cause.kind === "TransactionWriteConflict");
      if (!conflict) throw error;
      if (attempt >= 2)
        throw new Error("Schedule changed. Review the preview again.");
    }
  }
}

export const previewRegularClassChange = async (
  params: UpdateRegularClassParams,
) =>
  serializableTransaction(async (tx) => {
    const { calendar, previewToken, firstOccurrence } =
      await prepareRegularClassChange(tx, params);
    return {
      calendar,
      previewToken,
      effectiveAt: firstOccurrence.toISOString(),
    };
  });

export const updateRegularClass = async (
  params: UpdateRegularClassParams,
  actor?: ClassChangeActor,
) =>
  serializableTransaction(async (tx) => {
    const weeklyKey = weeklySlotLockKey(
      params.instructorId,
      params.weekday,
      params.startTime,
    );
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${weeklyKey}))`;
    await tx.$queryRaw`SELECT id FROM "Instructor" WHERE id = ${params.instructorId} FOR NO KEY UPDATE`;
    const prepared = await prepareRegularClassChange(tx, params);
    if (params.previewToken && params.previewToken !== prepared.previewToken)
      throw new Error("Schedule changed. Review the preview again.");
    const before = await tx.recurringClass.findUniqueOrThrow({
      where: { id: params.recurringClassId },
      include: {
        instructor: true,
        recurringClassAttendance: { include: { children: true } },
      },
    });
    const oldRecurringClass = await terminateRecurringClass(
      tx,
      params.recurringClassId,
      prepared.firstOccurrence,
      prepared.deletionCutoff,
      prepared.existing.subscription?.plan.twiceMonthly,
      prepared.existing.isGroup,
    );
    const childrenIds = [...new Set(params.childrenIds)];
    const ownerId = prepared.existing.subscription!.customerId;
    const { recurringClass: newRecurringClass, createdClasses } =
      await createRecurringClass(
        tx,
        {
          ...params,
          customerId: ownerId,
          childrenIds,
          subscriptionId: prepared.subscriptionId,
        },
        prepared.generationEnd,
        params.recurringClassId,
        prepared.existing.isGroup,
      );
    const instructor = newRecurringClass.instructorId
      ? await tx.instructor.findUniqueOrThrow({
          where: { id: newRecurringClass.instructorId },
        })
      : null;
    const beforeChildren = before.recurringClassAttendance.map(
      ({ children }) => ({ id: children.id, name: children.name }),
    );
    const afterChildren = await tx.child.findMany({
      where: { id: { in: childrenIds } },
      select: { id: true, name: true },
      orderBy: { id: "asc" },
    });
    const children = [
      ...new Map(
        [...beforeChildren, ...afterChildren].map((child) => [child.id, child]),
      ).values(),
    ];
    await recordClassChange(tx, actor, ownerId, children, {
      type: "REGULAR_CLASS_CHANGED",
      before: {
        recurringClassId: before.id,
        instructorId: before.instructorId,
        endAt: before.endAt?.toISOString() ?? null,
        children: beforeChildren,
        dateTime: before.startAt?.toISOString() ?? null,
        instructor: before.instructor?.name ?? "未設定",
      },
      after: {
        recurringClassId: newRecurringClass.id,
        instructorId: newRecurringClass.instructorId,
        endAt: newRecurringClass.endAt?.toISOString() ?? null,
        children: afterChildren,
        dateTime: newRecurringClass.startAt?.toISOString() ?? null,
        instructor: instructor?.name ?? "未設定",
      },
      effectiveAt: prepared.firstOccurrence.toISOString(),
    });
    return { oldRecurringClass, newRecurringClass, createdClasses };
  });

// Fetch recurring classes After endAt or endAt is null
export const getValidRecurringClasses = async (
  tx: Prisma.TransactionClient,
  date: Date,
) => {
  try {
    const recurringClasses = await tx.recurringClass.findMany({
      where: { OR: [{ endAt: { gte: date } }, { endAt: null }] },
      include: {
        subscription: { include: { plan: true } },
        recurringClassAttendance: true,
      },
    });

    return recurringClasses;
  } catch (error) {
    console.error("Database Error:", error);
    throw new Error("Failed to fetch recurring classes.");
  }
};

// Fetch recurring classes After endAt or endAt is null by instructor id
export const getValidRecurringClassesByInstructorId = async (
  instructorId: number,
  date: Date,
) => {
  try {
    const recurringClasses = await prisma.recurringClass.findMany({
      where: { instructorId, OR: [{ endAt: { gte: date } }, { endAt: null }] },
    });

    return recurringClasses;
  } catch (error) {
    console.error("Database Error:", error);
    throw new Error("Failed to fetch recurring classes.");
  }
};

// Get subscription by recurring class ID
export const getSubscriptionByRecurringClassId = async (
  recurringClassId: number,
) => {
  try {
    const recurringClass = await prisma.recurringClass.findUnique({
      where: { id: recurringClassId },
      include: {
        subscription: {
          include: {
            customer: true,
            plan: true,
          },
        },
      },
    });
    return recurringClass?.subscription || null;
  } catch (error) {
    console.error("Database Error:", error);
    throw new Error("Failed to get subscription by recurring class ID.");
  }
};
