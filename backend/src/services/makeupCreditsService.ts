import { Prisma } from "@prisma/client";
import { prisma } from "../../prisma/prismaClient";
import { nHoursLater, toJstDateKey } from "../utils/dateUtils";

export const MAX_IMPORTED_MAKEUP_CREDITS = 10_000;
export const MAX_MAKEUP_CREDITS = 2_147_483_647;

export const importMakeupGrant = (customerId: number, asOf: Date) => ({
  customerId,
  kind: "imported" as const,
  createdAt: asOf,
  expiresAt: nHoursLater(180 * 24, asOf),
});

export const lockMakeupCredits = async (
  tx: Prisma.TransactionClient,
  customerId: number,
) => {
  const key = `makeup-credit:${customerId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
};

export const getMakeupGrants = async (
  customerId: number,
  expiresAfter = new Date(),
  tx: Prisma.TransactionClient = prisma,
) => {
  const grants = await tx.makeupCreditEntry.findMany({
    where: { customerId, expiresAt: { gt: expiresAfter }, offset: null },
    select: {
      id: true,
      kind: true,
      expiresAt: true,
    },
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
  });

  return grants.map(({ id, expiresAt, kind }) => ({
    id,
    imported: kind === "imported",
    expiresAt: expiresAt!,
    remaining: 1,
  }));
};

export const getMakeupSubscription = (
  customerId: number,
  at: Date,
  tx: Prisma.TransactionClient = prisma,
) =>
  tx.subscription.findFirst({
    where: {
      customerId,
      startAt: { lte: at },
      OR: [{ endAt: null }, { endAt: { gt: at } }],
      customer: {
        OR: [{ terminationAt: null }, { terminationAt: { gt: at } }],
      },
    },
    orderBy: [{ startAt: "desc" }, { id: "desc" }],
    include: { plan: true, customer: { omit: { password: true } } },
  });

export const getMakeupCreditHistory = async (customerId: number) => {
  const [customer, entries] = await Promise.all([
    prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true },
    }),
    prisma.makeupCreditEntry.findMany({
      where: { customerId },
      orderBy: { id: "desc" },
      select: {
        id: true,
        kind: true,
        expiresAt: true,
        createdAt: true,
        note: true,
        adminId: true,
        bookingClassId: true,
        grantId: true,
      },
    }),
  ]);
  if (!customer) return null;
  const now = new Date();
  const activeGrantIds = new Set(
    entries
      .filter((entry) => entry.expiresAt && entry.expiresAt > now)
      .map((entry) => entry.id),
  );
  const consumedGrantIds = new Set(entries.map(({ grantId }) => grantId));
  const grants = entries
    .filter(({ id }) => activeGrantIds.has(id) && !consumedGrantIds.has(id))
    .map(({ id, kind, note, expiresAt }) => ({
      id,
      kind,
      note,
      expiresAt: expiresAt!,
    }));
  const history = entries.map(({ grantId: _grantId, ...entry }) => ({
    ...entry,
    quantity: _grantId === null ? 1 : -1,
    note: entry.kind === "booked" ? null : entry.note,
  }));
  return { remaining: grants.length, grants, history };
};

export const adjustMakeupCredits = (
  customerId: number,
  adminId: number,
  quantity: number,
  note: string,
  requestId: string,
  grantId?: number,
  expiryDate?: string,
) =>
  prisma.$transaction(async (tx) => {
    await lockMakeupCredits(tx, customerId);
    const customer = await tx.customer.findUnique({
      where: { id: customerId },
      select: { id: true },
    });
    if (!customer) return "missing";

    if (quantity !== (grantId === undefined ? 1 : -1)) return "invalid";
    const now = new Date();
    const today = toJstDateKey(now);
    const expiresAt = expiryDate
      ? new Date(`${expiryDate}T23:59:59.999+09:00`)
      : new Date(
          `${toJstDateKey(nHoursLater(180 * 24, now))}T23:59:59.999+09:00`,
        );
    if (
      expiryDate &&
      (grantId !== undefined ||
        Number.isNaN(expiresAt.getTime()) ||
        toJstDateKey(expiresAt) !== expiryDate)
    )
      return "invalid";

    const requestKey = `adjust:${requestId}`;
    const existing = await tx.makeupCreditEntry.findUnique({
      where: { customerId_requestKey: { customerId, requestKey } },
    });
    if (existing) {
      return existing.adminId === adminId &&
        existing.grantId === (grantId ?? null) &&
        existing.note === note &&
        (!expiryDate || existing.expiresAt?.getTime() === expiresAt.getTime())
        ? "saved"
        : "conflict";
    }

    if (expiryDate && expiryDate < today) return "invalid";
    if (grantId !== undefined) {
      const grant = await tx.makeupCreditEntry.findFirst({
        where: {
          id: grantId,
          customerId,
          expiresAt: { gt: now },
          offset: null,
        },
      });
      if (!grant) return "invalid";
      await tx.makeupCreditEntry.create({
        data: {
          customerId,
          adminId,
          note,
          requestKey,
          kind: "reduced",
          grantId,
        },
      });
    } else {
      await tx.makeupCreditEntry.create({
        data: {
          ...importMakeupGrant(customerId, now),
          expiresAt,
          kind: "granted",
          adminId,
          note,
          requestKey,
        },
      });
    }
    return "saved";
  });
