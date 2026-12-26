import { Prisma } from "@prisma/client";
import { prisma } from "../../prisma/prismaClient";
import { nHoursLater } from "../utils/dateUtils";

export const MAX_MAKEUP_CREDITS = 2_147_483_647;

export const importMakeupGrant = (
  customerId: number,
  quantity: number,
  asOf: Date,
) => ({
  customerId,
  quantity,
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
    where: { customerId, expiresAt: { gt: expiresAfter } },
    select: {
      id: true,
      quantity: true,
      expiresAt: true,
      offsets: { select: { quantity: true } },
    },
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
  });

  return grants
    .map(({ id, expiresAt, quantity, offsets }) => ({
      id,
      expiresAt: expiresAt!,
      remaining: offsets.reduce(
        (total, offset) => total + offset.quantity,
        quantity,
      ),
    }))
    .filter(({ remaining }) => remaining > 0);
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
        quantity: true,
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
  const remaining = entries.reduce(
    (total, entry) =>
      activeGrantIds.has(entry.grantId ?? entry.id)
        ? total + entry.quantity
        : total,
    0,
  );
  const history = entries.map(({ grantId: _grantId, ...entry }) => ({
    ...entry,
    note: entry.kind === "booked" ? null : entry.note,
  }));
  return { remaining, history };
};

export const adjustMakeupCredits = (
  customerId: number,
  adminId: number,
  quantity: number,
  note: string,
  requestId: string,
) =>
  prisma.$transaction(async (tx) => {
    await lockMakeupCredits(tx, customerId);
    const customer = await tx.customer.findUnique({
      where: { id: customerId },
      select: { id: true },
    });
    if (!customer) return "missing";

    const requestKey = `adjust:${requestId}`;
    const fingerprint = JSON.stringify([adminId, quantity, note]);
    const existing = await tx.makeupCreditEntry.findUnique({
      where: { customerId_requestKey: { customerId, requestKey } },
      select: { note: true, adminId: true },
    });

    if (existing) {
      const entries = await tx.makeupCreditEntry.findMany({
        where: {
          customerId,
          OR: [
            { requestKey },
            { requestKey: { startsWith: `${requestKey}:` } },
          ],
        },
        select: { quantity: true },
      });
      const initialQuantity = entries.reduce(
        (total, entry) => total + entry.quantity,
        0,
      );
      return JSON.stringify([
        existing.adminId,
        initialQuantity,
        existing.note,
      ]) === fingerprint
        ? "saved"
        : "conflict";
    }

    const now = new Date();
    const grants = await getMakeupGrants(customerId, now, tx);
    const remaining = grants.reduce(
      (total, grant) => total + grant.remaining,
      0,
    );
    if (remaining + quantity < 0 || remaining + quantity > MAX_MAKEUP_CREDITS)
      return "invalid";

    if (quantity > 0) {
      await tx.makeupCreditEntry.create({
        data: {
          ...importMakeupGrant(customerId, quantity, now),
          kind: "granted",
          adminId,
          note,
          requestKey,
        },
      });
      return "saved";
    }

    let toReduce = -quantity;
    const entries: Prisma.MakeupCreditEntryCreateManyInput[] = [];
    for (const grant of grants) {
      const reduction = Math.min(toReduce, grant.remaining);
      entries.push({
        customerId,
        adminId,
        note,
        requestKey: entries.length
          ? `${requestKey}:${entries.length}`
          : requestKey,
        kind: "reduced",
        grantId: grant.id,
        quantity: -reduction,
      });
      toReduce -= reduction;
      if (toReduce === 0) break;
    }
    await tx.makeupCreditEntry.createMany({ data: entries });
    return "saved";
  });
