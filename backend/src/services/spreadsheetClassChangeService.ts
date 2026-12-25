import { Prisma } from "@prisma/client";
import { isDeepStrictEqual } from "node:util";
import { prisma } from "../../prisma/prismaClient";
import type { SpreadsheetClassChange } from "../../../shared/schemas/spreadsheetClassChanges";
import { getJstDayRange } from "../utils/dateUtils";
import { cancelClassById, rebookClass } from "./classesService";
import { addInstructorAbsence } from "./instructorAbsenceService";

const active = ["booked", "rebooked"] as const;
const credit = [
  "canceledByCustomer",
  "canceledByInstructor",
  "canceledByAdmin",
] as const;
const isActive = (status: string) => active.some((value) => value === status);

export class SpreadsheetChangeConflict extends Error {}

export async function spreadsheetClassesForDay(day: string) {
  const { startOfDay, endOfDay } = getJstDayRange(day);
  const rows = await prisma.class.findMany({
    where: {
      dateTime: { gte: startOfDay, lte: endOfDay },
      status: { in: [...active, ...credit] },
    },
    orderBy: [{ dateTime: "asc" }, { id: "asc" }],
    select: {
      id: true,
      dateTime: true,
      status: true,
      updatedAt: true,
      rebookableUntil: true,
      customer: {
        select: { name: true, children: { select: { id: true, name: true } } },
      },
      instructor: { select: { id: true, nickname: true } },
      classAttendance: {
        select: { children: { select: { id: true, name: true } } },
      },
    },
  });
  return rows.map(({ customer, ...row }) => ({
    ...row,
    customer: { name: customer.name },
    customerChildren: customer.children,
  }));
}

export async function applySpreadsheetChange(
  adminId: number,
  input: SpreadsheetClassChange,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"sheet-change:" + input.requestId}))`;
    const prior = await tx.spreadsheetClassChange.findUnique({
      where: { requestId: input.requestId },
    });
    if (prior) {
      if (prior.adminId !== adminId || !isDeepStrictEqual(prior.input, input))
        throw new SpreadsheetChangeConflict(
          "この変更の識別子は使用済みです。もう一度内容を確認してください。",
        );
      return prior.result;
    }

    if (input.type !== "absence") {
      await tx.$queryRaw`SELECT id FROM "Class" WHERE id = ${input.classId} FOR UPDATE`;
    }
    const target =
      input.classId === null
        ? null
        : await tx.class.findUnique({
            where: { id: input.classId },
          });
    if (
      input.classId !== null &&
      (!target || target.updatedAt.toISOString() !== input.version)
    )
      throw new SpreadsheetChangeConflict(
        "クラスが変更されました。最新の予定を確認してください。",
      );

    let result: Prisma.InputJsonObject;
    if (input.type === "absence") {
      const absentAt = new Date(input.dateTime);
      const key =
        "instructor:" + input.instructorId + ":" + absentAt.toISOString();
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
      const affected = await tx.class.findFirst({
        where: {
          instructorId: input.instructorId,
          dateTime: absentAt,
          status: { in: [...active] },
        },
        select: { id: true, updatedAt: true },
      });
      if (
        (affected?.id ?? null) !== input.classId ||
        (affected?.updatedAt.toISOString() ?? null) !== input.version
      )
        throw new SpreadsheetChangeConflict(
          "この時間の予約が変更されました。最新の予定を確認してください。",
        );
      const saved = await addInstructorAbsence(
        { instructorId: input.instructorId, absentAt },
        tx,
      );
      result = {
        instructorId: saved.absence.instructorId,
        absentAt: saved.absence.absentAt.toISOString(),
        canceledClassIds: saved.canceledClasses.map((row) => row.id),
      };
    } else if (target) {
      if (input.type === "cancel") {
        if (!isActive(target.status))
          throw new SpreadsheetChangeConflict(
            "キャンセルできるクラスを選択してください。",
          );
        await cancelClassById(target.id, undefined, tx);
        result = { canceledClassId: target.id };
      } else {
        const destination = new Date(input.dateTime);
        if (
          destination <= new Date() ||
          (target.dateTime?.getTime() === destination.getTime() &&
            input.instructorId === target.instructorId)
        )
          throw new SpreadsheetChangeConflict(
            "別の将来の時間を指定してください。",
          );
        const childIds = [...new Set(input.childIds)];
        const children = await tx.child.count({
          where: { id: { in: childIds }, customerId: target.customerId },
        });
        if (children !== childIds.length)
          throw new SpreadsheetChangeConflict(
            "出席するお子様を確認してください。",
          );
        if (
          await tx.classAttendance.findFirst({
            where: {
              childrenId: { in: childIds },
              class: {
                id: { not: target.id },
                dateTime: destination,
                status: { in: [...active] },
              },
            },
          })
        )
          throw new SpreadsheetChangeConflict(
            "この時間にはお子様の別の予約があります。",
          );
        if (isActive(target.status))
          await cancelClassById(target.id, undefined, tx);
        if (!target.rebookableUntil)
          throw new SpreadsheetChangeConflict("有効な振替枠がありません。");
        const saved = await rebookClass(
          target,
          {
            dateTime: destination,
            instructorId: input.instructorId,
            customerId: target.customerId,
            status: "rebooked",
            classCode: target.classCode,
            rebookableUntil: target.rebookableUntil,
            updatedAt: new Date(),
            isFreeTrial: target.isFreeTrial,
            subscriptionId: target.subscriptionId ?? undefined,
            recurringClassId: target.recurringClassId ?? undefined,
          },
          childIds,
          undefined,
          tx,
        );
        result = { sourceClassId: target.id, newClassId: saved.id };
      }
    } else {
      throw new SpreadsheetChangeConflict("クラスが見つかりません。");
    }
    await tx.spreadsheetClassChange.create({
      data: { requestId: input.requestId, adminId, input, result },
    });
    return result;
  });
}
