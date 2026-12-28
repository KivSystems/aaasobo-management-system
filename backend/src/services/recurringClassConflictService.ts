import type { Prisma } from "@prisma/client";

export const weeklySlotLockKey = (
  instructorId: number,
  weekday: number,
  startTime: string,
) =>
  `instructor-weekly:${instructorId}:${weekday}:${startTime.padStart(5, "0")}`;

export async function loadRecurringClassConflictChecker(
  tx: Prisma.TransactionClient,
  instructorId: number,
  from: Date,
) {
  const [classes, programs] = await Promise.all([
    tx.recurringClass.findMany({
      where: { instructorId, startAt: { not: null } },
      select: { id: true, startAt: true, endAt: true },
    }),
    tx.instructorProgramSlot.findMany({
      where: { instructorId, dateTime: { gte: from } },
      select: { dateTime: true },
    }),
  ]);
  const toWeeklySlot = (date: Date) => {
    const jst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
    return { weekday: jst.getUTCDay(), time: jst.toISOString().slice(11, 16) };
  };
  const slots = classes.map((regular) => ({
    ...regular,
    ...toWeeklySlot(regular.startAt!),
  }));
  const programSlots = programs.map((program) => ({
    ...program,
    ...toWeeklySlot(program.dateTime),
  }));
  return (
    weekday: number,
    startTime: string,
    firstOccurrence: Date,
    excludeId = -1,
  ) =>
    slots.some(
      (slot) =>
        slot.id !== excludeId &&
        (!slot.endAt || slot.endAt > firstOccurrence) &&
        slot.weekday === weekday &&
        slot.time === startTime.padStart(5, "0"),
    ) ||
    programSlots.some(
      (slot) =>
        slot.dateTime >= firstOccurrence &&
        slot.weekday === weekday &&
        slot.time === startTime.padStart(5, "0"),
    );
}
