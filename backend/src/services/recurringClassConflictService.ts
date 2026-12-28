import type { Prisma } from "@prisma/client";
import {
  firstWeeklyOccurrence,
  getWeeklyParts,
  timeKey,
} from "./programScheduleOccurrences";

export async function loadRecurringClassConflictChecker(
  tx: Prisma.TransactionClient,
  instructorId: number,
  from: Date,
) {
  const [classes, legacy, programs] = await Promise.all([
    tx.recurringClass.findMany({
      where: { instructorId, startAt: { not: null } },
      select: { id: true, startAt: true, endAt: true },
    }),
    tx.instructorProgramSlot.findMany({
      where: { instructorId, dateTime: { gte: from } },
      select: { dateTime: true },
    }),
    tx.instructorProgramSchedule.findMany({
      where: {
        instructorId,
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: from } }],
      },
      include: { instructor: { select: { terminationAt: true } } },
    }),
  ]);
  const slots = classes.map((regular) => ({
    ...regular,
    ...getWeeklyParts(regular.startAt!),
  }));
  const legacySlots = legacy.map((program) => ({
    ...program,
    ...getWeeklyParts(program.dateTime),
  }));
  return (
    weekday: number,
    startTime: string,
    firstOccurrence: Date,
    excludeId = -1,
  ) => {
    const time = startTime.padStart(5, "0");
    if (
      slots.some(
        (slot) =>
          slot.id !== excludeId &&
          (!slot.endAt || slot.endAt > firstOccurrence) &&
          slot.weekday === weekday &&
          slot.startTime === time,
      )
    )
      return "regular" as const;
    if (
      legacySlots.some(
        (slot) =>
          slot.dateTime >= firstOccurrence &&
          slot.weekday === weekday &&
          slot.startTime === time,
      )
    )
      return "program" as const;
    if (
      programs.some((rule) => {
        if (rule.weekday !== weekday || timeKey(rule.startTime) !== time)
          return false;
        const first = firstWeeklyOccurrence(
          weekday,
          time,
          new Date(
            Math.max(firstOccurrence.getTime(), rule.effectiveFrom.getTime()),
          ),
        );
        return (
          (!rule.effectiveTo || first < rule.effectiveTo) &&
          (!rule.instructor.terminationAt ||
            first < rule.instructor.terminationAt)
        );
      })
    )
      return "program" as const;
    return null;
  };
}
