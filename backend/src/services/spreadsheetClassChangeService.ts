import { Prisma } from "@prisma/client";
import { isDeepStrictEqual } from "node:util";
import { prisma } from "../../prisma/prismaClient";
import type { SpreadsheetClassChange } from "../../../shared/schemas/spreadsheetClassChanges";
import {
  cancelClassById,
  InstructorUnavailableError,
  rebookClass,
} from "./classesService";

const active = ["booked", "rebooked"] as const;
const credit = [
  "canceledByCustomer",
  "canceledByInstructor",
  "canceledByAdmin",
] as const;
const isActive = (status: string) => active.some((value) => value === status);
const isCredit = (status: string) => credit.some((value) => value === status);
const customerSelect = {
  id: true,
  name: true,
  children: { select: { id: true, name: true }, orderBy: { name: "asc" } },
} satisfies Prisma.CustomerSelect;

class SpreadsheetChangeConflict extends Error {}

export function spreadsheetChangeError(error: unknown) {
  if (error instanceof SpreadsheetChangeConflict) return error.message;
  if (
    error instanceof InstructorUnavailableError ||
    (error instanceof Error &&
      error.message === "rebooking credit unavailable") ||
    (error instanceof Prisma.PrismaClientKnownRequestError &&
      ["P2002", "P2034"].includes(error.code))
  )
    return "振替枠・予約状況が変更されたか、操作できない状態です。最新の予定を確認してください。";
}

export function searchSpreadsheetCustomers(query: string) {
  const name = { contains: query, mode: "insensitive" } as const;
  return prisma.customer.findMany({
    where: {
      terminationAt: null,
      OR: [{ name }, { children: { some: { name } } }],
    },
    select: customerSelect,
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 30,
  });
}

export async function spreadsheetClassOptions(
  scope: { customerId: number } | { classIds: number[] },
) {
  const now = new Date();
  const classes = await prisma.class.findMany({
    where: {
      dateTime: { not: null },
      ...("classIds" in scope
        ? { id: { in: scope.classIds } }
        : {
            customerId: scope.customerId,
            OR: [
              { status: { in: [...active] }, dateTime: { not: null } },
              {
                status: { in: [...credit] },
                isFreeTrial: false,
                rebookableUntil: { gt: now },
              },
            ],
          }),
    },
    orderBy: [{ dateTime: "asc" }, { id: "asc" }],
    select: {
      id: true,
      dateTime: true,
      status: true,
      updatedAt: true,
      rebookableUntil: true,
      canceledChildIds: true,
      customer: { select: customerSelect },
      instructor: { select: { id: true, nickname: true } },
      classAttendance: { select: { childrenId: true } },
    },
  });

  const missingByCustomer = new Map<number, number[]>();
  for (const row of classes) {
    if (
      !isCredit(row.status) ||
      row.classAttendance.length ||
      row.canceledChildIds.length
    )
      continue;
    const ids = missingByCustomer.get(row.customer.id) ?? [];
    ids.push(row.id);
    missingByCustomer.set(row.customer.id, ids);
  }
  const snapshots = new Map<number, number[]>();
  if (missingByCustomer.size) {
    const history = await prisma.classChangeHistory.findMany({
      where: {
        customerId: { in: [...missingByCustomer.keys()] },
        type: "CLASS_CANCELED",
      },
      select: { details: true, children: true },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    });
    const wanted = new Set([...missingByCustomer.values()].flat());
    for (const entry of history) {
      const detail = entry.details as { target?: { classId?: number } };
      const id = detail.target?.classId;
      if (
        !id ||
        !wanted.has(id) ||
        snapshots.has(id) ||
        !Array.isArray(entry.children)
      )
        continue;
      snapshots.set(
        id,
        entry.children.flatMap((child) => {
          if (
            typeof child !== "object" ||
            !child ||
            Array.isArray(child) ||
            typeof child.id !== "number"
          )
            return [];
          return [child.id];
        }),
      );
    }
  }

  const customers = new Map(
    classes.map(({ customer }) => [customer.id, customer]),
  );
  if ("customerId" in scope && !customers.has(scope.customerId)) {
    const customer = await prisma.customer.findUnique({
      where: { id: scope.customerId },
      select: customerSelect,
    });
    if (customer) customers.set(customer.id, customer);
  }
  return {
    customers: [...customers.values()],
    classes: classes.map(
      ({ customer, classAttendance, canceledChildIds, dateTime, ...row }) => ({
        ...row,
        dateTime: dateTime!.toISOString(),
        customerId: customer.id,
        attendeeIds: (classAttendance.length
          ? classAttendance.map(({ childrenId }) => childrenId)
          : canceledChildIds.length
            ? canceledChildIds
            : snapshots.get(row.id) ?? []
        ).filter((id) => customer.children.some((child) => child.id === id)),
      }),
    ),
    instructors: await prisma.instructor.findMany({
      where: { terminationAt: null },
      select: { id: true, nickname: true },
      orderBy: { nickname: "asc" },
    }),
  };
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
      if (prior.adminId !== adminId || !isDeepStrictEqual(prior.input, input)) {
        throw new SpreadsheetChangeConflict(
          "この変更は登録済みです。最新の予定を確認してください。",
        );
      }
      return prior.result;
    }
    await tx.$queryRaw`SELECT id FROM "Class" WHERE id = ${input.classId} FOR UPDATE`;
    const target = await tx.class.findUnique({ where: { id: input.classId } });
    if (!target || target.updatedAt.toISOString() !== input.version) {
      throw new SpreadsheetChangeConflict(
        "クラスが変更されました。最新の予定を確認してください。",
      );
    }

    let result: Prisma.InputJsonObject;
    if (input.type === "cancel") {
      if (!isActive(target.status))
        throw new SpreadsheetChangeConflict(
          "キャンセルできるクラスを選択してください。",
        );
      await cancelClassById(target.id, undefined, tx);
      result = { canceledClassId: target.id };
    } else {
      const cancelFirst = input.type === "cancelAndRebook";
      if (cancelFirst ? !isActive(target.status) : !isCredit(target.status)) {
        throw new SpreadsheetChangeConflict(
          "操作に対応するクラスを選択してください。",
        );
      }
      const destination = new Date(input.dateTime);
      const now = new Date();
      if (
        destination <= now ||
        (target.dateTime?.getTime() === destination.getTime() &&
          input.instructorId === target.instructorId)
      ) {
        throw new SpreadsheetChangeConflict(
          "別の将来の時間を指定してください。",
        );
      }
      if (
        !target.rebookableUntil ||
        target.rebookableUntil <= now ||
        destination > target.rebookableUntil
      ) {
        throw new SpreadsheetChangeConflict(
          "振替期限内の予約枠を選択してください。",
        );
      }
      const childIds = [...new Set(input.childIds)].sort((a, b) => a - b);
      const children = await tx.child.count({
        where: { id: { in: childIds }, customerId: target.customerId },
      });
      if (children !== childIds.length)
        throw new SpreadsheetChangeConflict(
          "出席するお子様を確認してください。",
        );
      for (const id of childIds) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"sheet-child:" + id + ":" + destination.toISOString()}))`;
      }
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
      if (cancelFirst) await cancelClassById(target.id, undefined, tx);
      const saved = await rebookClass(
        target,
        {
          dateTime: destination,
          instructorId: input.instructorId,
          customerId: target.customerId,
          status: "rebooked",
          classCode: target.classCode,
          rebookableUntil: target.rebookableUntil,
          updatedAt: now,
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
    await tx.spreadsheetClassChange.create({
      data: { requestId: input.requestId, adminId, input, result },
    });
    return result;
  });
}
