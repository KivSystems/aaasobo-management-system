import type { Prisma } from "@prisma/client";
import { nextClassOccurrence } from "../utils/classRecurrence";

export async function loadRecurringClassConflictChecker(
  tx: Prisma.TransactionClient,
  instructorId: number,
) {
  const classes = await tx.recurringClass.findMany({
    where: { instructorId, startAt: { not: null } },
    select: { id: true, startAt: true, endAt: true, monthWeeks: true },
  });
  const slots = classes.map((regular) => {
    const jst = new Date(regular.startAt!.getTime() + 9 * 60 * 60 * 1000);
    return {
      ...regular,
      weekday: jst.getUTCDay(),
      time: jst.toISOString().slice(11, 16),
    };
  });
  return (
    weekday: number,
    startTime: string,
    firstOccurrence: Date,
    excludeId = -1,
    monthWeeks?: number[],
  ) =>
    slots.some((slot) => {
      if (
        slot.id === excludeId ||
        slot.weekday !== weekday ||
        slot.time !== startTime.padStart(5, "0")
      )
        return false;
      if (monthWeeks === undefined)
        return !slot.endAt || slot.endAt > firstOccurrence;
      const commonWeeks =
        monthWeeks.length && slot.monthWeeks.length
          ? monthWeeks.filter((week) => slot.monthWeeks.includes(week))
          : monthWeeks.length
            ? monthWeeks
            : slot.monthWeeks;
      if (
        monthWeeks.length &&
        slot.monthWeeks.length &&
        commonWeeks.length === 0
      )
        return false;
      const overlapStart =
        slot.startAt! > firstOccurrence ? slot.startAt! : firstOccurrence;
      return (
        !slot.endAt ||
        nextClassOccurrence(overlapStart, commonWeeks) < slot.endAt
      );
    });
}
