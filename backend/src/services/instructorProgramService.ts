import { isWeeklyClosedWeekday } from "../../../shared/utils/businessCalendar";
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
      ({
        id,
        instructor,
        instructorId,
        program,
        name,
        weekday,
        startTime,
      }) => ({
        id,
        instructorId,
        instructorName: instructor.nickname,
        program,
        name: name ?? (program === "CLUB" ? "クラブアーソボ" : "ALA"),
        weekday,
        startTime: timeKey(startTime),
      }),
    ),
    legacySlotCount,
  };
}

export async function changeProgramSlots(request: ProgramSlotChangeRequest) {
  return prisma.$transaction(async (tx) => {
    if ("scheduleId" in request) {
      const { scheduleId } = request;
      // Discover the weekly key and re-read under the lock for stale deletions.
      const before = await tx.instructorProgramSchedule.findUnique({
        where: { id: scheduleId },
      });
      if (!before || before.effectiveTo)
        throw new ProgramSlotError("開催スケジュールは既に削除されています。");
      await lockWeeklySlots(tx, [
        weeklySlotLockKey(
          before.instructorId,
          before.weekday,
          timeKey(before.startTime),
        ),
      ]);
      const current = await tx.instructorProgramSchedule.findUnique({
        where: { id: scheduleId },
      });
      if (!current || current.effectiveTo)
        throw new ProgramSlotError("開催スケジュールは既に削除されています。");

      // Detect a stale serializable regular-class edit snapshot.
      await tx.$executeRaw`UPDATE "Instructor" SET "updatedAt" = "updatedAt" WHERE id = ${current.instructorId}`;
      const now = new Date();
      if (current.effectiveFrom >= now)
        await tx.instructorProgramSchedule.delete({
          where: { id: scheduleId },
        });
      else
        await tx.instructorProgramSchedule.update({
          where: { id: scheduleId },
          data: { effectiveTo: now },
        });
      return { removed: 1, created: 0 };
    }

    const { schedule } = request;
    if (isWeeklyClosedWeekday(schedule.weekday))
      throw new ProgramSlotError(
        "日曜日は休業日のため開催スケジュールを登録できません。",
        400,
      );
    await lockWeeklySlots(tx, [
      weeklySlotLockKey(
        schedule.instructorId,
        schedule.weekday,
        schedule.startTime,
      ),
    ]);
    // A serializable regular-class edit may have taken its snapshot before
    // acquiring the weekly lock. Advance the teacher row version without
    // changing its values so that edit's row lock detects the stale snapshot.
    await tx.$executeRaw`UPDATE "Instructor" SET "updatedAt" = "updatedAt" WHERE id = ${schedule.instructorId}`;
    const effectiveFrom = new Date();
    const { instructorId, weekday, startTime, program } = schedule;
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
          new Date(Math.max(first.getTime(), existing.effectiveFrom.getTime())),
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
    await tx.instructorProgramSchedule.create({
      data: {
        ...schedule,
        startTime: parseWeeklyTime(schedule.startTime),
        effectiveFrom,
      },
    });
    return { removed: 0, created: 1 };
  });
}
