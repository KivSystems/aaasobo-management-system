import { prisma } from "../../prisma/prismaClient";
import type {
  ProgramSlotChangeRequest,
  ProgramSlotsResponse,
} from "../../../shared/schemas/programSlots";
import {
  firstWeeklyOccurrence,
  getWeeklyParts,
  lockWeeklySlots,
  parseWeeklyTime,
  timeKey,
  weeklySlotLockKey,
} from "./programScheduleOccurrences";

export class ProgramSlotError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 409 = 409,
  ) {
    super(message);
  }
}

export async function getProgramSlots(): Promise<ProgramSlotsResponse> {
  const now = new Date();
  const [instructors, schedules, legacySlotCount] = await Promise.all([
    prisma.instructor.findMany({
      where: { OR: [{ terminationAt: null }, { terminationAt: { gt: now } }] },
      select: { id: true, nickname: true, terminationAt: true },
      orderBy: [{ nickname: "asc" }, { id: "asc" }],
    }),
    prisma.instructorProgramSchedule.findMany({
      where: { effectiveTo: null },
      include: { instructor: { select: { nickname: true } } },
      orderBy: [
        { weekday: "asc" },
        { startTime: "asc" },
        { instructorId: "asc" },
      ],
    }),
    prisma.instructorProgramSlot.count({ where: { dateTime: { gt: now } } }),
  ]);
  return {
    instructors: instructors.map((instructor) => ({
      ...instructor,
      terminationAt: instructor.terminationAt?.toISOString() ?? null,
    })),
    schedules: schedules.map(
      ({ id, instructor, instructorId, program, weekday, startTime }) => ({
        id,
        instructorId,
        instructorName: instructor.nickname,
        program,
        weekday,
        startTime: timeKey(startTime),
      }),
    ),
    legacySlotCount,
  };
}

export async function changeProgramSlots({
  originalId,
  replacement,
}: ProgramSlotChangeRequest) {
  return prisma.$transaction(async (tx) => {
    // Discover the old weekly key, then re-read under the lock for stale edits.
    const before =
      originalId === undefined
        ? null
        : await tx.instructorProgramSchedule.findUnique({
            where: { id: originalId },
          });
    if (originalId !== undefined && (!before || before.effectiveTo))
      throw new ProgramSlotError("開催スケジュールが変更されています。");
    await lockWeeklySlots(tx, [
      ...(before
        ? [
            weeklySlotLockKey(
              before.instructorId,
              before.weekday,
              timeKey(before.startTime),
            ),
          ]
        : []),
      ...(replacement
        ? [
            weeklySlotLockKey(
              replacement.instructorId,
              replacement.weekday,
              replacement.startTime,
            ),
          ]
        : []),
    ]);
    const oldSchedule =
      originalId === undefined
        ? null
        : await tx.instructorProgramSchedule.findUnique({
            where: { id: originalId },
          });
    if (originalId !== undefined && (!oldSchedule || oldSchedule.effectiveTo))
      throw new ProgramSlotError("開催スケジュールが変更されています。");

    // A serializable regular-class edit can have taken its snapshot before it
    // acquired the weekly lock. Advance the teacher row version (without
    // changing its values), so that edit's row lock detects a stale snapshot.
    const instructorIds = [
      ...new Set([
        ...(oldSchedule ? [oldSchedule.instructorId] : []),
        ...(replacement ? [replacement.instructorId] : []),
      ]),
    ].sort((a, b) => a - b);
    for (const instructorId of instructorIds) {
      await tx.$executeRaw`UPDATE "Instructor" SET "updatedAt" = "updatedAt" WHERE id = ${instructorId}`;
    }

    const now = new Date();
    // A not-yet-effective imported rule should keep its planned cutover when
    // amended before it starts, rather than creating retrospective slots.
    const effectiveFrom =
      oldSchedule && oldSchedule.effectiveFrom > now
        ? oldSchedule.effectiveFrom
        : now;

    if (replacement) {
      const { instructorId, weekday, startTime, program } = replacement;
      const first = firstWeeklyOccurrence(weekday, startTime, effectiveFrom);
      const instructor = await tx.instructor.findUnique({
        where: { id: instructorId },
        select: { terminationAt: true },
      });
      if (
        !instructor ||
        (instructor.terminationAt && instructor.terminationAt <= first)
      )
        throw new ProgramSlotError(
          "開催時点で在籍している講師を指定してください。",
          400,
        );
      const until = instructor.terminationAt;
      const isWeeklySlot = (dateTime: Date) => {
        const parts = getWeeklyParts(dateTime);
        return parts.weekday === weekday && parts.startTime === startTime;
      };
      const dateRange = { gte: first, ...(until ? { lt: until } : {}) };
      const [programs, legacy, classes, recurring] = await Promise.all([
        tx.instructorProgramSchedule.findMany({
          where: {
            instructorId,
            weekday,
            startTime: parseWeeklyTime(startTime),
            ...(originalId ? { id: { not: originalId } } : {}),
            OR: [{ effectiveTo: null }, { effectiveTo: { gt: first } }],
          },
        }),
        tx.instructorProgramSlot.findMany({
          where: { instructorId, dateTime: dateRange },
        }),
        tx.class.findMany({
          where: {
            instructorId,
            dateTime: dateRange,
            status: {
              in: ["booked", "rebooked", "completed", "reservedMonthly"],
            },
          },
          select: { dateTime: true },
        }),
        tx.recurringClass.findMany({
          where: {
            instructorId,
            startAt: { not: null },
            OR: [{ endAt: null }, { endAt: { gt: first } }],
          },
          select: { startAt: true, endAt: true },
        }),
      ]);

      if (
        programs.some((existing) => {
          const next = firstWeeklyOccurrence(
            weekday,
            startTime,
            new Date(
              Math.max(first.getTime(), existing.effectiveFrom.getTime()),
            ),
          );
          return (
            (!existing.effectiveTo || next < existing.effectiveTo) &&
            (!until || next < until)
          );
        })
      )
        throw new ProgramSlotError(
          "同じ曜日・時刻に別のALA・クラブ開催スケジュールがあります。",
        );
      if (
        legacy.some(
          (slot) => slot.program !== program && isWeeklySlot(slot.dateTime),
        )
      )
        throw new ProgramSlotError(
          "旧形式の開催枠と種類が重複します。旧インポートデータの確認が必要です。",
        );
      if (classes.some((item) => item.dateTime && isWeeklySlot(item.dateTime)))
        throw new ProgramSlotError(
          "同じ曜日・時刻に予約済みまたは仮予約中のクラスがあります。",
        );
      if (
        recurring.some((item) => {
          if (!item.startAt || !isWeeklySlot(item.startAt)) return false;
          const next = firstWeeklyOccurrence(
            weekday,
            startTime,
            new Date(Math.max(first.getTime(), item.startAt.getTime())),
          );
          return (!item.endAt || next < item.endAt) && (!until || next < until);
        })
      )
        throw new ProgramSlotError(
          "同じ曜日・時刻にレギュラークラスがあります。",
        );
      // Absences and business closures remain date-level calendar exceptions,
      // not reasons to prevent registering an otherwise ongoing weekly rule.
    }
    if (oldSchedule) {
      if (oldSchedule.effectiveFrom >= now)
        await tx.instructorProgramSchedule.delete({
          where: { id: oldSchedule.id },
        });
      else
        await tx.instructorProgramSchedule.update({
          where: { id: oldSchedule.id },
          data: { effectiveTo: now },
        });
    }
    if (replacement) {
      await tx.instructorProgramSchedule.create({
        data: {
          ...replacement,
          startTime: parseWeeklyTime(replacement.startTime),
          effectiveFrom,
        },
      });
    }
    return { removed: oldSchedule ? 1 : 0, created: replacement ? 1 : 0 };
  });
}
