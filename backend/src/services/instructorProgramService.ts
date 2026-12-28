import { Prisma } from "@prisma/client";
import { prisma } from "../../prisma/prismaClient";
import type {
  ProgramSchedule,
  ProgramSlot,
  ProgramSlotChangeRequest,
  ProgramSlotsResponse,
} from "../../../shared/schemas/programSlots";
import { weeklySlotLockKey } from "./recurringClassConflictService";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const SLOT_MS = 25 * 60 * 1000;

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
  const [instructors, slots] = await Promise.all([
    prisma.instructor.findMany({
      where: { OR: [{ terminationAt: null }, { terminationAt: { gt: now } }] },
      select: { id: true, nickname: true, terminationAt: true },
      orderBy: [{ nickname: "asc" }, { id: "asc" }],
    }),
    prisma.instructorProgramSlot.findMany({
      where: { dateTime: { gt: now } },
      include: { instructor: { select: { nickname: true } } },
      orderBy: [{ dateTime: "asc" }, { instructorId: "asc" }],
    }),
  ]);
  return {
    instructors: instructors.map((instructor) => ({
      ...instructor,
      terminationAt: instructor.terminationAt?.toISOString() ?? null,
    })),
    slots: slots.map(({ instructor, dateTime, ...slot }) => ({
      ...slot,
      instructorName: instructor.nickname,
      dateTime: dateTime.toISOString(),
    })),
  };
}

type DatedSlot = Omit<ProgramSlot, "dateTime"> & { dateTime: Date };

function getOccurrences(schedule: ProgramSchedule): DatedSlot[] {
  const { instructorId, program, firstDate, lastDate, startTime } = schedule;
  const first = Date.parse(`${firstDate}T${startTime}:00+09:00`);
  const last = Date.parse(`${lastDate}T${startTime}:00+09:00`);
  const slots: DatedSlot[] = [];
  for (let date = first; date <= last; date += WEEK_MS) {
    slots.push({ instructorId, program, dateTime: new Date(date) });
  }
  return slots;
}

const slotKey = ({ instructorId, dateTime }: DatedSlot) =>
  `${instructorId}:${dateTime.toISOString()}`;
const jstLabel = (dateTime: Date) =>
  new Date(dateTime.getTime() + 9 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 16)
    .replace("T", " ");

async function lockKeys(tx: Prisma.TransactionClient, keys: string[]) {
  const sorted = [...new Set(keys)].sort();
  if (!sorted.length) return;
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtext(key))
    FROM (SELECT key FROM unnest(ARRAY[${Prisma.join(sorted)}]::text[]) AS keys(key) ORDER BY key) AS ordered
  `;
}

function overlaps(a: Date, b: Date) {
  return Math.abs(a.getTime() - b.getTime()) < SLOT_MS;
}

export async function changeProgramSlots({
  originals,
  replacement,
}: ProgramSlotChangeRequest) {
  const oldSlots: DatedSlot[] = originals.map((slot) => ({
    ...slot,
    dateTime: new Date(slot.dateTime),
  }));
  const newSlots = replacement ? getOccurrences(replacement) : [];
  const originalKeys = new Set(oldSlots.map(slotKey));
  if (originalKeys.size !== oldSlots.length)
    throw new ProgramSlotError("編集対象が重複しています。", 400);

  return prisma.$transaction(
    async (tx) => {
      const allSlots = [...oldSlots, ...newSlots];
      await lockKeys(
        tx,
        allSlots.map((slot) => {
          const jst = new Date(slot.dateTime.getTime() + 9 * 60 * 60 * 1000);
          return weeklySlotLockKey(
            slot.instructorId,
            jst.getUTCDay(),
            jst.toISOString().slice(11, 16),
          );
        }),
      );
      await lockKeys(
        tx,
        allSlots.map((slot) => `instructor:${slotKey(slot)}`),
      );

      const now = new Date();
      if (allSlots.some((slot) => slot.dateTime <= now))
        throw new ProgramSlotError("過去の開催枠は変更できません。", 400);

      if (oldSlots.length > 0) {
        const current = await tx.instructorProgramSlot.findMany({
          where: { OR: oldSlots },
        });
        if (current.length !== oldSlots.length)
          throw new ProgramSlotError(
            "開催枠が変更されています。最新の一覧を読み込んでください。",
          );
      }

      if (replacement && newSlots.length > 0) {
        const instructorId = replacement.instructorId;
        const first = newSlots[0].dateTime;
        const last = newSlots[newSlots.length - 1].dateTime;
        const range = {
          gte: new Date(first.getTime() - SLOT_MS),
          lte: new Date(last.getTime() + SLOT_MS),
        };
        const [instructor, programs, classes, recurringClasses, absences] =
          await Promise.all([
            tx.instructor.findUnique({
              where: { id: instructorId },
              select: { terminationAt: true },
            }),
            tx.instructorProgramSlot.findMany({
              where: { instructorId, dateTime: range },
            }),
            tx.class.findMany({
              where: {
                instructorId,
                dateTime: range,
                status: {
                  in: ["booked", "rebooked", "completed", "reservedMonthly"],
                },
              },
              select: { dateTime: true },
            }),
            tx.recurringClass.findMany({
              where: {
                instructorId,
                startAt: { not: null, lte: last },
                OR: [{ endAt: null }, { endAt: { gt: first } }],
              },
              select: { startAt: true, endAt: true },
            }),
            tx.instructorAbsence.findMany({
              where: { instructorId, absentAt: range },
            }),
          ]);
        if (
          !instructor ||
          (instructor.terminationAt && instructor.terminationAt <= last)
        )
          throw new ProgramSlotError(
            "開催期間中に在籍している講師を指定してください。",
            400,
          );
        for (const slot of newSlots) {
          const date = slot.dateTime;
          const label = jstLabel(date);
          if (
            programs.some(
              (p) =>
                !originalKeys.has(slotKey(p)) && overlaps(p.dateTime, date),
            )
          )
            throw new ProgramSlotError(
              `${label} は別のALA・クラブ開催枠と重複します。`,
            );
          if (classes.some((c) => c.dateTime && overlaps(c.dateTime, date)))
            throw new ProgramSlotError(
              `${label} は予約済みクラスと重複します。`,
            );
          if (absences.some((a) => overlaps(a.absentAt, date)))
            throw new ProgramSlotError(`${label} は講師の欠席枠と重複します。`);
          if (
            recurringClasses.some((c) => {
              if (
                !c.startAt ||
                c.startAt > date ||
                (c.endAt && c.endAt <= date)
              )
                return false;
              const offset = (date.getTime() - c.startAt.getTime()) % WEEK_MS;
              return offset < SLOT_MS || WEEK_MS - offset < SLOT_MS;
            })
          )
            throw new ProgramSlotError(
              `${label} はレギュラークラスと重複します。`,
            );
        }
      }

      const removed = oldSlots.length
        ? (
            await tx.instructorProgramSlot.deleteMany({
              where: { OR: oldSlots },
            })
          ).count
        : 0;
      const created = newSlots.length
        ? (await tx.instructorProgramSlot.createMany({ data: newSlots })).count
        : 0;
      return { removed, created };
    },
    { timeout: 30_000 },
  );
}
