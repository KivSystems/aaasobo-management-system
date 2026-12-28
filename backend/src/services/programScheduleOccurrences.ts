import type { InstructorProgram, Prisma } from "@prisma/client";

const JST_MS = 9 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function getWeeklyParts(date: Date) {
  const jst = new Date(date.getTime() + JST_MS);
  return {
    weekday: jst.getUTCDay(),
    startTime: jst.toISOString().slice(11, 16),
  };
}

export function firstWeeklyOccurrence(
  weekday: number,
  startTime: string,
  from: Date,
): Date {
  const jst = new Date(from.getTime() + JST_MS);
  const offset = (weekday - jst.getUTCDay() + 7) % 7;
  jst.setUTCDate(jst.getUTCDate() + offset);
  const [hours, minutes] = startTime.split(":").map(Number);
  jst.setUTCHours(hours, minutes, 0, 0);
  let occurrence = jst.getTime() - JST_MS;
  if (occurrence < from.getTime()) occurrence += WEEK_MS;
  return new Date(occurrence);
}

export const timeKey = (time: Date) => time.toISOString().slice(11, 16);
export const parseWeeklyTime = (time: string) =>
  new Date(`1970-01-01T${time}:00Z`);

type ProgramOccurrence = {
  instructorId: number;
  program: InstructorProgram;
  name?: string | null;
  dateTime: Date;
};

type WeeklyRule = {
  instructorId: number;
  program: InstructorProgram;
  name: string | null;
  weekday: number;
  startTime: Date;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  instructor?: { terminationAt: Date | null };
};

// The same recurrence calculation is used for calendar ranges, availability and
// administrative conflict checks, without materializing date-instance rows.
function expandProgramRules(
  rules: WeeklyRule[],
  from: Date,
  until: Date,
): ProgramOccurrence[] {
  return rules.flatMap((rule) => {
    const start = new Date(
      Math.max(from.getTime(), rule.effectiveFrom.getTime()),
    );
    const end = Math.min(
      until.getTime(),
      rule.effectiveTo?.getTime() ?? Infinity,
      rule.instructor?.terminationAt?.getTime() ?? Infinity,
    );
    const first = firstWeeklyOccurrence(
      rule.weekday,
      timeKey(rule.startTime),
      start,
    );
    const dates: ProgramOccurrence[] = [];
    for (let time = first.getTime(); time < end; time += WEEK_MS)
      dates.push({
        instructorId: rule.instructorId,
        program: rule.program,
        name: rule.name,
        dateTime: new Date(time),
      });
    return dates;
  });
}

export async function getProgramOccurrences(
  tx: Prisma.TransactionClient,
  from: Date,
  until: Date,
  instructorIds?: number[],
): Promise<ProgramOccurrence[]> {
  const instructorWhere = instructorIds
    ? { instructorId: { in: instructorIds } }
    : {};
  const [legacy, weekly] = await Promise.all([
    tx.instructorProgramSlot.findMany({
      where: { ...instructorWhere, dateTime: { gte: from, lt: until } },
    }),
    tx.instructorProgramSchedule.findMany({
      where: {
        ...instructorWhere,
        effectiveFrom: { lt: until },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: from } }],
      },
      include: { instructor: { select: { terminationAt: true } } },
    }),
  ]);
  // Legacy rows remain occupied on their original dates only. A new weekly
  // rule of the same kind can overlap a legacy row, but never render it twice.
  const slots = new Map<string, ProgramOccurrence>();
  for (const occurrence of [
    ...legacy,
    ...expandProgramRules(weekly, from, until),
  ]) {
    slots.set(
      `${occurrence.instructorId}:${occurrence.dateTime.toISOString()}`,
      occurrence,
    );
  }
  return [...slots.values()].sort(
    (a, b) =>
      a.dateTime.getTime() - b.dateTime.getTime() ||
      a.instructorId - b.instructorId,
  );
}

export const weeklySlotLockKey = (
  instructorId: number,
  weekday: number,
  startTime: string,
) =>
  `instructor-weekly:${instructorId}:${weekday}:${startTime.padStart(5, "0")}`;

export async function lockWeeklySlots(
  tx: Prisma.TransactionClient,
  keys: string[],
) {
  for (const key of [...new Set(keys)].sort())
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}
